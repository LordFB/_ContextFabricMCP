import path from "node:path";
import type { Plugin, PluginInitContext } from "../core/plugin.js";
import type { Artifact, ClaimCandidate, Entity, EntityRef, Evidence, JsonObject } from "../shared/types.js";

interface IndexedArtifact { artifact: Artifact; content?: string }
interface PackageRecord { name: string; directory: string; ref: EntityRef; artifact: Artifact; manifest: PackageManifest }
interface PackageManifest { name?: string; private?: boolean; workspaces?: string[] | { packages?: string[] }; dependencies?: Record<string, string>; devDependencies?: Record<string, string>; scripts?: Record<string, string> }
interface ArchitectureConfig extends JsonObject { shardIndex?: number; shardCount?: number }
const FRAMEWORK_EXTENSIONS = [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts", ".prisma"];

const TECHNOLOGIES: Array<{ match: (name: string) => boolean; name: string }> = [
  { match: name => name === "react", name: "React" },
  { match: name => name === "next", name: "Next.js" },
  { match: name => name === "tailwindcss", name: "Tailwind CSS" },
  { match: name => name === "prisma" || name === "@prisma/client", name: "Prisma" },
  { match: name => name === "typescript", name: "TypeScript" },
  { match: name => name === "storybook" || name.startsWith("@storybook/"), name: "Storybook" }
];

function relativePath(item: IndexedArtifact): string { return String(item.artifact.metadata.relativePath ?? item.artifact.name ?? "").replace(/\\/g, "/"); }
function evidence(artifact: Pick<Artifact, "id">, explanation: string): Evidence[] {
  return [{ kind: "artifact", artifactFragment: { artifactId: artifact.id, locator: { type: "generic", value: "whole artifact" } }, explanation }];
}
function locationEvidence(artifact: Artifact, content: string, offset: number, explanation: string): Evidence[] {
  const before = content.slice(0, offset).split(/\r?\n/), line = before.length, column = (before.at(-1)?.length ?? 0) + 1;
  return [{ kind: "artifact", artifactFragment: { artifactId: artifact.id, locator: { type: "source-range", start: { line, column }, end: { line, column: column + 1 } } }, explanation }];
}
function workspacePatterns(manifest: PackageManifest): string[] {
  return Array.isArray(manifest.workspaces) ? manifest.workspaces : manifest.workspaces?.packages ?? [];
}
function matchesWorkspace(parentDirectory: string, childDirectory: string, patterns: string[]): boolean {
  const relative = parentDirectory ? path.posix.relative(parentDirectory, childDirectory) : childDirectory;
  return patterns.some(pattern => {
    const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "§§").replace(/\*/g, "[^/]*").replace(/§§/g, ".*").replace(/\/$/, "");
    return new RegExp(`^${escaped}$`).test(relative);
  });
}

/** Evidence-backed M2 resolver/enricher. Static heuristics remain Claims, never Observations. */
export class ProjectIntelligencePlugin implements Plugin {
  readonly manifest = {
    id: "context.project-intelligence", name: "Project and Framework Intelligence", version: "0.1.3", apiVersion: "1",
    roles: ["resolver" as const, "enricher" as const], entrypoint: "dist/plugins/project-intelligence.js"
  };
  private context?: PluginInitContext;
  async initialize(context: PluginInitContext): Promise<void> { this.context = context; }
  async start(): Promise<void> {
    const ctx = this.context; if (!ctx) throw new Error("Plugin was not initialized");
    const learnedRules = await ctx.services.rules.list(), config = ctx.config as ArchitectureConfig, shardCount = Math.max(1, Math.floor(Number(config.shardCount) || 1)), shardIndex = Math.max(0, Math.min(shardCount - 1, Math.floor(Number(config.shardIndex) || 0)));
    const packages = shardIndex === 0 ? await this.indexPackages(ctx) : [];
    if (shardIndex === 0) await this.connectPackageTopology(packages, ctx);
    // R-012 / TAS §117: do not hydrate every project blob for framework checks.
    // Architecture roles below stream entities independently without N+1 artifact queries.
    for await (const item of ctx.services.artifacts.scan({ extensions: FRAMEWORK_EXTENSIONS, shardIndex, shardCount, batchSize: 128 })) {
      if (!item.content) continue;
      const relative = relativePath(item);
      await this.indexReact(item, relative, ctx);
      await this.indexRoutes(item, relative, ctx);
      await this.indexPrisma(item, relative, ctx);
      await this.indexStorybook(item, relative, ctx);
      await this.indexTailwind(item, relative, ctx);
    }
    let claims: ClaimCandidate[] = [];
    for await (const entity of ctx.services.entities.scan({ shardIndex, shardCount, batchSize: 512 })) {
      const claim = this.inferArchitectureRole(entity, learnedRules); if (claim) claims.push(claim);
      if (claims.length >= 512) { await ctx.services.emit.emitBatch({ claims }); claims = []; }
    }
    if (claims.length) await ctx.services.emit.emitBatch({ claims });
  }

  private async indexPackages(ctx: PluginInitContext): Promise<PackageRecord[]> {
    const records: PackageRecord[] = [];
    for await (const item of ctx.services.artifacts.scan({ extensions: [".json"] })) {
      if (path.posix.basename(relativePath(item)) !== "package.json" || !item.content) continue;
      let manifest: PackageManifest;
      try { manifest = JSON.parse(item.content ?? "") as PackageManifest; } catch { continue; }
      const relative = relativePath(item), directory = path.posix.dirname(relative) === "." ? "" : path.posix.dirname(relative);
      const name = manifest.name ?? (directory ? path.posix.basename(directory) : ctx.project.name);
      const ev = evidence(item.artifact, "Package manifest declares project topology");
      const ref = await ctx.services.emit.emitEntity({ kind: "core:package", name, qualifiedName: directory || ".",
        identity: { strategy: "artifact-local", scope: item.artifact.sourceId, key: `package:${directory || "."}` },
        primaryArtifact: { artifactId: item.artifact.id, locator: { type: "generic", value: "package manifest" } },
        attributes: { directory, private: manifest.private ?? false, workspaceRoot: Boolean(manifest.workspaces) }, evidence: ev, confidence: 1 });
      records.push({ name, directory, ref, artifact: item.artifact, manifest });
      const dependencies = { ...manifest.dependencies, ...manifest.devDependencies };
      for (const dependency of Object.keys(dependencies)) {
        const technology = TECHNOLOGIES.find(item => item.match(dependency)); if (!technology) continue;
        const tech = await ctx.services.emit.emitEntity({ kind: "core:technology", name: technology.name,
          identity: { strategy: "qualified-name", scope: "technology", key: technology.name.toLowerCase() }, attributes: { package: dependency }, evidence: ev, confidence: 1 });
        await ctx.services.emit.emitRelationship({ type: "core:uses", source: { entityId: ref.id }, target: { entityId: tech.id }, status: "observed", evidence: ev, attributes: { dependency }, confidence: 1 });
      }
      if (dependencies.next) {
        const application = await ctx.services.emit.emitEntity({ kind: "core:application", name, qualifiedName: directory || ".",
          identity: { strategy: "artifact-local", scope: item.artifact.sourceId, key: `application:${directory || "."}` },
          primaryArtifact: { artifactId: item.artifact.id, locator: { type: "generic", value: "Next.js dependency" } },
          attributes: { framework: "Next.js", directory }, evidence: ev, confidence: 1 });
        await ctx.services.emit.emitRelationship({ type: "core:contains", source: { entityId: application.id }, target: { entityId: ref.id }, status: "observed", evidence: ev, confidence: 1 });
      }
    }
    return records;
  }

  private async connectPackageTopology(packages: PackageRecord[], ctx: PluginInitContext): Promise<void> {
    const byName = new Map(packages.map(item => [item.name, item]));
    for (const child of packages) {
      const parent = packages.filter(item => item !== child && workspacePatterns(item.manifest).length > 0 &&
          matchesWorkspace(item.directory, child.directory, workspacePatterns(item.manifest)))
        .sort((a, b) => b.directory.length - a.directory.length)[0];
      if (parent) await ctx.services.emit.emitRelationship({ type: "core:contains", source: { entityId: parent.ref.id }, target: { entityId: child.ref.id }, status: "observed",
        evidence: evidence(parent.artifact, "Workspace package lies within the declared project boundary"), confidence: 1 });
      for (const dependency of Object.keys({ ...child.manifest.dependencies, ...child.manifest.devDependencies })) {
        const target = byName.get(dependency); if (!target) continue;
        await ctx.services.emit.emitRelationship({ type: "core:depends-on", source: { entityId: child.ref.id }, target: { entityId: target.ref.id }, status: "observed",
          evidence: evidence(child.artifact, `Manifest declares local package dependency ${dependency}`), confidence: 1 });
      }
    }
  }

  private async indexReact(item: IndexedArtifact, relative: string, ctx: PluginInitContext): Promise<void> {
    if (!/\.[jt]sx$/.test(relative) || !/[<][A-Za-z]|React\./.test(item.content ?? "")) return;
    const pattern = /export\s+(?:default\s+)?(?:function|class|const)\s+([A-Z][A-Za-z0-9_]*)/g;
    for (const match of item.content!.matchAll(pattern)) {
      const ev = locationEvidence(item.artifact, item.content!, match.index ?? 0, "Exported JSX-bearing declaration");
      await ctx.services.emit.emitEntity({ kind: "core:component", name: match[1]!, qualifiedName: `${relative}#${match[1]}`,
        identity: { strategy: "artifact-local", scope: relative, key: `component:${match[1]}` },
        primaryArtifact: { artifactId: item.artifact.id, locator: (ev[0]!.artifactFragment!).locator }, attributes: { framework: "React" }, evidence: ev, confidence: 1 });
    }
  }

  private async indexRoutes(item: IndexedArtifact, relative: string, ctx: PluginInitContext): Promise<void> {
    const content = item.content ?? "", ev = evidence(item.artifact, "Framework route convention or explicit router call");
    const appPage = relative.match(/(?:^|\/)app\/(.+\/)?page\.[jt]sx?$/);
    const appApi = relative.match(/(?:^|\/)app\/api\/(.+\/)?route\.[jt]sx?$/);
    const pagesRoute = relative.match(/(?:^|\/)pages\/(?!_)(.+)\.[jt]sx?$/);
    const emitRoute = async (routePath: string, kind: "core:route" | "core:endpoint", method?: string) => {
      const normalized = `/${routePath.replace(/\/(page|route)$/, "").replace(/\(.*?\)\/?/g, "").replace(/\/index$/, "")}`.replace(/\/+/g, "/");
      await ctx.services.emit.emitEntity({ kind, name: method ? `${method} ${normalized}` : normalized, qualifiedName: normalized,
        identity: { strategy: "artifact-local", scope: relative, key: `${kind}:${method ?? "page"}:${normalized}` },
        primaryArtifact: { artifactId: item.artifact.id, locator: { type: "generic", value: "route module" } }, attributes: { routePath: normalized, ...(method ? { method } : {}) }, evidence: ev, confidence: 1 });
    };
    if (appPage) await emitRoute(appPage[1]?.replace(/\/$/, "") ?? "", "core:route");
    if (pagesRoute) {
      const route = pagesRoute[1]!;
      if (route.startsWith("api/")) await emitRoute(route.slice(4), "core:endpoint", "ANY"); else await emitRoute(route, "core:route");
    }
    if (appApi) for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) if (new RegExp(`export\\s+(?:async\\s+)?function\\s+${method}\\b`).test(content)) await emitRoute(`api/${appApi[1]?.replace(/\/$/, "") ?? ""}`, "core:endpoint", method);
    const express = /(?:app|router)\.(get|post|put|patch|delete)\s*\(\s*["'`]([^"'`]+)["'`]/gi;
    for (const match of content.matchAll(express)) await emitRoute(match[2]!, "core:endpoint", match[1]!.toUpperCase());
  }

  private async indexPrisma(item: IndexedArtifact, relative: string, ctx: PluginInitContext): Promise<void> {
    if (!relative.endsWith("schema.prisma")) return;
    for (const match of item.content!.matchAll(/\bmodel\s+([A-Za-z_][\w]*)\s*\{([\s\S]*?)\}/g)) {
      const fields = [...match[2]!.matchAll(/^\s*([A-Za-z_]\w*)\s+([^\s]+)/gm)].map(field => ({ name: field[1]!, type: field[2]! }));
      await ctx.services.emit.emitEntity({ kind: "prisma:model", name: match[1]!, qualifiedName: `${relative}#${match[1]}`,
        identity: { strategy: "artifact-local", scope: relative, key: `model:${match[1]}` }, primaryArtifact: { artifactId: item.artifact.id, locator: { type: "generic", value: `model ${match[1]}` } },
        attributes: { fields }, evidence: locationEvidence(item.artifact, item.content!, match.index ?? 0, "Prisma model declaration"), confidence: 1 });
    }
  }

  private async indexStorybook(item: IndexedArtifact, relative: string, ctx: PluginInitContext): Promise<void> {
    if (!/\.stories\.[jt]sx?$/.test(relative)) return;
    const title = item.content!.match(/title\s*:\s*["'`]([^"'`]+)["'`]/)?.[1] ?? path.posix.basename(relative).split(".")[0]!;
    await ctx.services.emit.emitEntity({ kind: "core:story", name: title, qualifiedName: relative,
      identity: { strategy: "artifact-local", scope: relative, key: `story:${title}` }, primaryArtifact: { artifactId: item.artifact.id, locator: { type: "generic", value: "Storybook module" } },
      attributes: { framework: "Storybook" }, evidence: evidence(item.artifact, "Storybook filename and metadata"), confidence: 1 });
  }

  private async indexTailwind(item: IndexedArtifact, relative: string, ctx: PluginInitContext): Promise<void> {
    if (!/(?:^|\/)tailwind\.config\.[cm]?[jt]s$/.test(relative)) return;
    await ctx.services.emit.emitEntity({ kind: "core:technology", name: "Tailwind CSS", identity: { strategy: "qualified-name", scope: "technology", key: "tailwind css" },
      attributes: { configuredBy: relative }, evidence: evidence(item.artifact, "Tailwind configuration file"), confidence: 1 });
  }

  private inferArchitectureRole(entity: Entity, learnedRules: Array<Record<string, unknown>>): ClaimCandidate | undefined {
    if (!entity.primaryArtifactId) return;
    const relative = entity.qualifiedName?.split("#", 1)[0] ?? "";
    const rules: Array<{ role: string; pattern: RegExp }> = [
      { role: "controller", pattern: /(?:controller|route|handler)/i }, { role: "service", pattern: /service/i },
      { role: "repository", pattern: /repositor/i }, { role: "gateway", pattern: /gateway|client/i },
      { role: "presentation", pattern: /component|view|page/i }, { role: "persistence", pattern: /model|schema|database/i },
      { role: "infrastructure", pattern: /infra|adapter/i }
    ];
    const learned = learnedRules.find(rule => rule.state === "verified" && typeof rule.matcher === "object" && rule.matcher && typeof (rule.matcher as { filenameSuffix?: unknown }).filenameSuffix === "string" && entity.name.endsWith(String((rule.matcher as { filenameSuffix: string }).filenameSuffix)));
    if (learned) {
      const role = String((learned.effect as { architectureRole?: string } | undefined)?.architectureRole ?? "unknown");
      return { claimType: "context.architecture:role", subject: { entityId: entity.id }, predicate: "has-role", object: role,
        confidence: Number(learned.confidence ?? 0.9), sourceClass: "learned-rule", evidence: evidence({ id: entity.primaryArtifactId }, `Verified project rule ${String(learned.name)}`), metadata: { ruleId: String(learned.id), method: "verified-learned-rule" } };
    }
    const nameRule = rules.find(rule => rule.pattern.test(entity.name)), pathRule = rules.find(rule => rule.pattern.test(relative)), match = nameRule ?? pathRule; if (!match) return;
    const confidence = nameRule ? 0.9 : 0.72;
    return { claimType: "context.architecture:role", subject: { entityId: entity.id }, predicate: "has-role", object: match.role,
      confidence, sourceClass: "derived", evidence: evidence({ id: entity.primaryArtifactId }, nameRule ? `Entity name matches ${match.role} convention` : `Source path matches ${match.role} convention`),
      metadata: { method: nameRule ? "name-convention" : "path-convention", categoricalConfidence: nameRule ? "strong structural match" : "convention match" } };
  }
}
