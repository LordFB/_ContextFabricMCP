import path from "node:path";
import type { Plugin, PluginInitContext } from "../core/plugin.js";
import type { Artifact, Entity, EntityRef, Evidence, JsonObject } from "../shared/types.js";

interface ArtifactContent { artifact: Artifact; content?: string }
interface FigmaRecord { ref: EntityRef; name: string; variants: string[]; artifact: Artifact }
const ev = (artifact: Artifact, explanation: string): Evidence[] => [{ kind: "artifact", artifactFragment: { artifactId: artifact.id, locator: { type: "generic", value: "whole artifact" } }, explanation }];
const relative = (item: ArtifactContent) => String(item.artifact.metadata.relativePath ?? item.artifact.name ?? "").replace(/\\/g, "/");
const normalized = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "");

function propMetadata(content: string, component: string): { props: JsonObject[]; variants: string[]; states: string[]; slots: string[] } {
  const body = content.match(new RegExp(`(?:interface|type)\\s+${component}Props(?:\\s*=)?\\s*\\{([\\s\\S]*?)\\}`))?.[1] ?? "";
  const props: JsonObject[] = [], variants: string[] = [], states: string[] = [], slots: string[] = [];
  for (const match of body.matchAll(/^\s*([A-Za-z_]\w*)(\?)?\s*:\s*([^;\n]+)/gm)) {
    const name = match[1]!, type = match[3]!.trim(); props.push({ name, type, optional: Boolean(match[2]) });
    const literals = [...type.matchAll(/["'`]([^"'`]+)["'`]/g)].map(item => item[1]!); if (literals.length > 1) variants.push(...literals);
    if (type === "boolean" || /^is[A-Z]/.test(name)) states.push(name); if (name === "children" || /ReactNode|Element|slot/i.test(type)) slots.push(name);
  }
  return { props, variants: [...new Set(variants)], states: [...new Set(states)], slots: [...new Set(slots)] };
}

export class DesignSystemPlugin implements Plugin {
  readonly manifest = { id: "context.design-system", name: "Design System Intelligence", version: "0.1.0", apiVersion: "1",
    roles: ["extractor" as const, "resolver" as const, "enricher" as const], entrypoint: "dist/plugins/design-system.js" };
  private context?: PluginInitContext;
  async initialize(context: PluginInitContext): Promise<void> { this.context = context; }
  async start(): Promise<void> {
    const ctx = this.context; if (!ctx) throw new Error("Plugin was not initialized");
    const codeComponents = await ctx.services.entities.list({ kinds: ["core:component"], limit: 25_000 }), tokens = new Map<string, { ref: EntityRef; used: boolean; artifact: Artifact }>(), figma: FigmaRecord[] = [];
    for await (const item of ctx.services.artifacts.scan()) if (item.content) {
      await this.tokens(item, ctx, tokens); await this.enrichComponents(item, codeComponents, ctx); await this.stories(item, codeComponents, ctx);
      if (/\.[jt]sx?$/.test(relative(item))) await this.hierarchy(item, codeComponents, ctx);
      const hardcoded = [...item.content.matchAll(/#[0-9a-fA-F]{3,8}\b|\brgba?\s*\(/g)].filter(match => !item.content!.slice(Math.max(0, (match.index ?? 0) - 80), match.index).includes("--"));
      if (hardcoded.length) await ctx.services.emit.emitGap({ type: "unsupported-pattern", title: `Hard-coded visual values in ${relative(item)}`, description: `${hardcoded.length} color values bypass design tokens.`,
        targetRefs: [{ kind: "artifact", id: item.artifact.id }], evidence: ev(item.artifact, "Literal color usage"), priority: 40, confidence: 1 });
      if (item.artifact.artifactType === "figma:file" || item.artifact.uri.startsWith("figma://")) figma.push(...await this.figma(item, ctx, tokens));
    }
    for await (const item of ctx.services.artifacts.scan()) if (item.content) for (const match of item.content.matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/g)) { const token = tokens.get(match[1]!); if (token) token.used = true; }
    const mappedCode = new Set<string>(), mappedFigma = new Set<string>();
    const componentsByName = new Map<string, Entity[]>(); for (const component of codeComponents) { const group = componentsByName.get(normalized(component.name)) ?? []; group.push(component); componentsByName.set(normalized(component.name), group); }
    for (const design of figma) {
      const candidates = componentsByName.get(normalized(design.name)) ?? []; if (candidates.length !== 1) continue;
      const code = candidates[0]!, codeVariants = Array.isArray(code.attributes.variants) ? code.attributes.variants.map(String) : [];
      const variantOverlap = design.variants.some(value => codeVariants.map(normalized).includes(normalized(value))), score = 0.6 + 0.1 + (variantOverlap ? 0.25 : 0);
      if (score < 0.85) continue;
      const codeEvidence = code.provenance.flatMap(item => item.evidence).slice(0, 5);
      await ctx.services.emit.emitRelationship({ type: "context.design:maps-to", source: { entityId: code.id }, target: { entityId: design.ref.id }, status: "inferred", confidence: score,
        evidence: [...codeEvidence, ...ev(design.artifact, "Unique exact name and shared variant signal")], attributes: { method: "name+variant", categoricalConfidence: "strong structural match" } });
      mappedCode.add(code.id); mappedFigma.add(design.ref.id);
    }
    for (const component of codeComponents) if (!mappedCode.has(component.id)) await ctx.services.emit.emitGap({ type: "missing-link", title: `Code component has no verified Figma mapping: ${component.name}`,
      targetRefs: [{ kind: "entity", id: component.id }], evidence: component.provenance.flatMap(item => item.evidence).slice(0, 10), priority: 50, confidence: 0.9 });
    for (const design of figma) if (!mappedFigma.has(design.ref.id)) await ctx.services.emit.emitGap({ type: "missing-link", title: `Figma component has no verified code mapping: ${design.name}`,
      targetRefs: [{ kind: "entity", id: design.ref.id }], evidence: ev(design.artifact, "No multi-signal code match reached threshold"), priority: 50, confidence: 0.9 });
    for (const [name, token] of tokens) if (!token.used) await ctx.services.emit.emitGap({ type: "missing-link", title: `Unused design token: ${name}`,
      targetRefs: [{ kind: "entity", id: token.ref.id }], evidence: ev(token.artifact, "Token declared without indexed usage"), priority: 60, confidence: 0.95 });
    for (const [name, items] of componentsByName) if (items.length > 1) await ctx.services.emit.emitGap({ type: "ambiguous-identity", title: `Duplicate component implementation: ${name}`,
      targetRefs: items.map(item => ({ kind: "entity", id: item.id })), evidence: items.flatMap(item => item.provenance.flatMap(value => value.evidence)).slice(0, 20), priority: 30, confidence: 1 });
  }

  private async tokens(item: ArtifactContent, ctx: PluginInitContext, tokens: Map<string, { ref: EntityRef; used: boolean; artifact: Artifact }>): Promise<void> {
    const content = item.content!;
    const declarations = [...content.matchAll(/(--[A-Za-z0-9_-]+)\s*:\s*([^;}{]+)/g)].map(match => ({ name: match[1]!, value: match[2]!.trim(), category: "css-variable" }));
    if (/tokens?.*\.json$/i.test(relative(item))) try {
      const walk = (value: unknown, prefix: string[] = []): void => { if (!value || typeof value !== "object") return; const record = value as Record<string, unknown>;
        if ("value" in record) declarations.push({ name: prefix.join("."), value: String(record.value), category: String(record.type ?? "token-json") });
        else for (const [key, child] of Object.entries(record)) walk(child, [...prefix, key]); };
      walk(JSON.parse(content));
    } catch { /* Malformed JSON remains a searchable artifact. */ }
    if (/tailwind\.config\.[cm]?[jt]s$/.test(relative(item))) for (const match of content.matchAll(/([A-Za-z][\w-]*)\s*:\s*["'`]((?:#|rgb|hsl|oklch)[^"'`]+)["'`]/g)) declarations.push({ name: `tailwind.${match[1]}`, value: match[2]!, category: "tailwind" });
    for (const declaration of declarations) {
      const token = await ctx.services.emit.emitEntity({ kind: "core:design-token", name: declaration.name, qualifiedName: declaration.name,
        identity: { strategy: "semantic", scope: ctx.project.id, key: `design-token:${declaration.name.toLowerCase()}` }, attributes: { category: declaration.category },
        evidence: ev(item.artifact, `Design token declaration ${declaration.name}`), confidence: 1 });
      await ctx.services.emit.emitClaim({ claimType: "context.design:token-value", subject: { entityId: token.id }, predicate: "has-value", object: declaration.value,
        confidence: 1, sourceClass: "deterministic", evidence: ev(item.artifact, `Declared token value ${declaration.value}`), metadata: { category: declaration.category } });
      const existing = tokens.get(declaration.name); tokens.set(declaration.name, { ref: token, used: existing?.used ?? false, artifact: item.artifact });
    }
    for (const match of content.matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/g)) { const token = tokens.get(match[1]!); if (token) token.used = true; }
  }

  private async enrichComponents(item: ArtifactContent, components: Entity[], ctx: PluginInitContext): Promise<void> {
    const matching = components.filter(entity => entity.primaryArtifactId === item.artifact.id);
    for (const component of matching) { const metadata = propMetadata(item.content!, component.name);
      component.attributes = { ...component.attributes, framework: "React", ...metadata };
      await ctx.services.emit.emitEntity({ kind: "core:component", name: component.name, ...(component.qualifiedName ? { qualifiedName: component.qualifiedName } : {}),
        identity: { strategy: "artifact-local", scope: relative(item), key: `component:${component.name}` }, primaryArtifact: { artifactId: item.artifact.id, locator: { type: "generic", value: `component ${component.name}` } },
        attributes: component.attributes, evidence: component.provenance.flatMap(value => value.evidence), confidence: 1 }); }
  }

  private async hierarchy(item: ArtifactContent, components: Entity[], ctx: PluginInitContext): Promise<void> {
    const owners = components.filter(entity => entity.primaryArtifactId === item.artifact.id), byName = new Map<string, Entity[]>();
    for (const component of components) { const group = byName.get(component.name) ?? []; group.push(component); byName.set(component.name, group); }
    const tags = [...new Set([...item.content!.matchAll(/<([A-Z][A-Za-z0-9_.]*)\b/g)].map(match => match[1]!.split(".")[0]!))];
    for (const owner of owners) for (const tag of tags) { const targets = byName.get(tag) ?? []; if (targets.length !== 1 || targets[0]!.id === owner.id) continue;
      await ctx.services.emit.emitRelationship({ type: "core:renders", source: { entityId: owner.id }, target: { entityId: targets[0]!.id }, status: "observed", evidence: ev(item.artifact, `JSX renders ${tag}`), confidence: 1 }); }
  }

  private async stories(item: ArtifactContent, components: Entity[], ctx: PluginInitContext): Promise<void> {
    if (item.artifact.artifactType === "storybook:index") {
      const payload = JSON.parse(item.content!) as { entries?: Record<string, { id?: string; title?: string; name?: string; type?: string; importPath?: string; tags?: string[] }> };
      for (const [id, entry] of Object.entries(payload.entries ?? {})) if (entry.type === "story") await ctx.services.emit.emitEntity({ kind: "core:story", name: `${entry.title ?? "Story"}/${entry.name ?? id}`,
        identity: { strategy: "external", scope: item.artifact.sourceId, key: entry.id ?? id }, primaryArtifact: { artifactId: item.artifact.id, locator: { type: "generic", value: `entries.${id}` } },
        attributes: { storyId: entry.id ?? id, title: entry.title ?? "", variant: entry.name ?? "", importPath: entry.importPath ?? "", tags: entry.tags ?? [], baseUrl: item.artifact.metadata.baseUrl ?? "" }, evidence: ev(item.artifact, "Storybook index entry"), confidence: 1 });
      return;
    }
    if (!/\.stories\.[jt]sx?$/.test(relative(item))) return;
    const componentName = item.content!.match(/component\s*:\s*([A-Z][A-Za-z0-9_]*)/)?.[1]; if (!componentName) return;
    const target = components.filter(entity => entity.name === componentName); const stories = (await ctx.services.entities.forArtifact(item.artifact.id)).filter(entity => entity.kind === "core:story");
    if (target.length === 1) for (const story of stories) await ctx.services.emit.emitRelationship({ type: "core:renders", source: { entityId: story.id }, target: { entityId: target[0]!.id }, status: "observed", evidence: ev(item.artifact, `Story metadata names ${componentName}`), confidence: 1 });
  }

  private async figma(item: ArtifactContent, ctx: PluginInitContext, tokens: Map<string, { ref: EntityRef; used: boolean; artifact: Artifact }>): Promise<FigmaRecord[]> {
    let payload: { document?: unknown; styles?: Record<string, { name?: string; styleType?: string }> }; try { payload = JSON.parse(item.content!); } catch { return []; }
    const output: FigmaRecord[] = [];
    const visit = async (node: unknown): Promise<void> => { if (!node || typeof node !== "object") return; const value = node as { id?: string; name?: string; type?: string; children?: unknown[]; componentPropertyDefinitions?: Record<string, { variantOptions?: string[] }> };
      if (value.id && value.name && ["COMPONENT", "COMPONENT_SET"].includes(value.type ?? "")) {
        const variants = Object.values(value.componentPropertyDefinitions ?? {}).flatMap(property => property.variantOptions ?? []);
        const ref = await ctx.services.emit.emitEntity({ kind: "core:figma-node", name: value.name, qualifiedName: `${item.artifact.uri}/node/${value.id}`,
          identity: { strategy: "external", scope: String(item.artifact.metadata.fileKey ?? item.artifact.externalId ?? item.artifact.sourceId), key: value.id },
          primaryArtifact: { artifactId: item.artifact.id, locator: { type: "generic", value: `Figma node ${value.id}` } }, attributes: { nodeType: value.type ?? "", variants }, evidence: ev(item.artifact, `Figma ${value.type} node`), confidence: 1 });
        output.push({ ref, name: value.name, variants, artifact: item.artifact });
      }
      for (const child of value.children ?? []) await visit(child);
    };
    await visit(payload.document);
    for (const [styleId, style] of Object.entries(payload.styles ?? {})) { const name = style.name ?? styleId, ref = await ctx.services.emit.emitEntity({ kind: "core:design-token", name,
      identity: { strategy: "external", scope: String(item.artifact.metadata.fileKey ?? item.artifact.sourceId), key: styleId }, attributes: { category: `figma-${String(style.styleType ?? "style").toLowerCase()}` }, evidence: ev(item.artifact, "Figma published style"), confidence: 1 });
      tokens.set(name, { ref, used: false, artifact: item.artifact }); }
    return output;
  }
}
