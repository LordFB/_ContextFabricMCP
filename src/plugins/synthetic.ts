import type { Plugin, PluginInitContext } from "../core/plugin.js";

export class SyntheticSourcePlugin implements Plugin {
  readonly manifest = {
    id: "context.synthetic",
    name: "Synthetic Foundation Fixture",
    version: "0.1.0",
    apiVersion: "1",
    roles: ["source-provider" as const, "extractor" as const],
    entrypoint: "dist/plugins/synthetic.js"
  };
  private context?: PluginInitContext;
  async initialize(context: PluginInitContext): Promise<void> { this.context = context; }
  async start(): Promise<void> {
    if (!this.context) throw new Error("Plugin was not initialized");
    const sourceId = "synthetic-source";
    const artifact = await this.context.services.emit.emitArtifact({
      sourceId, artifactType: "synthetic:text", uri: "synthetic://foundation/hello",
      name: "Foundation fixture", mediaType: "text/plain", content: new TextEncoder().encode("hello context fabric"),
      metadata: { fixture: true }
    });
    const evidence = [{ kind: "artifact" as const, refId: artifact.id, explanation: "Synthetic fixture input" }];
    await this.context.services.emit.emitObservation({
      type: "context.synthetic:text-content", subject: { artifactId: artifact.id }, predicate: "contains-text",
      object: "hello context fabric", evidence, confidence: 1, deterministic: true
    });
    await this.context.services.emit.emitEntity({
      kind: "core:documentation", name: "Foundation fixture",
      identity: { strategy: "artifact-local", scope: "synthetic://foundation/hello", key: "document" },
      primaryArtifact: { artifactId: artifact.id, locator: { type: "generic", value: "whole artifact" } },
      attributes: { fixture: true }, evidence, confidence: 1
    });
  }
}
