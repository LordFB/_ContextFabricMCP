import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import readline from "node:readline";
import type { KnowledgeApi } from "../core/knowledge-api.js";

interface RpcRequest { jsonrpc: "2.0"; id?: string | number; method: string; params?: Record<string, unknown> }
interface RpcResponse { jsonrpc: "2.0"; id?: string | number | undefined; result?: unknown; error?: { code: number; message: string } }
const MAX_HTTP_REQUEST_BYTES = 1024 * 1024;

const tools = [
  { name: "search", description: "Find exact symbols and named project entities, optionally filtered by kind and confidence.", inputSchema: { type: "object", properties: { query: { type: "string" }, limit: { type: "number" }, kinds: { type: "array", items: { type: "string" } }, confidenceMin: { type: "number" } }, required: ["query"] } },
  { name: "inspect", description: "Inspect an entity, its graph edges, and source references.", inputSchema: { type: "object", properties: { entityId: { type: "string" } }, required: ["entityId"] } },
  { name: "source", description: "Retrieve source-backed artifact evidence.", inputSchema: { type: "object", properties: { artifactId: { type: "string" } }, required: ["artifactId"] } },
  { name: "context", description: "Build a bounded hybrid context pack for coding, architecture, or human investigation.", inputSchema: { type: "object", properties: { query: { type: "string" }, mode: { enum: ["compact", "standard", "deep"] }, consumer: { enum: ["coding", "architecture", "human"] } }, required: ["query"] } }
  ,{ name: "architecture", description: "Inspect packages, applications, technologies, routes, components, data models, and evidence-backed role claims.", inputSchema: { type: "object", properties: {} } }
  ,{ name: "trace", description: "Trace bounded graph paths from one entity to another or through its downstream neighborhood.", inputSchema: { type: "object", properties: { startId: { type: "string" }, endId: { type: "string" }, maxDepth: { type: "number" } }, required: ["startId"] } }
];

export class McpServer {
  constructor(private readonly knowledge: KnowledgeApi) {}
  async handle(request: RpcRequest): Promise<RpcResponse | undefined> {
    if (request.method === "notifications/initialized") return undefined;
    try {
      if (request.method === "initialize") return { jsonrpc: "2.0", id: request.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: { listChanged: false }, resources: { subscribe: false, listChanged: false } }, serverInfo: { name: "context-fabric", version: "0.1.0" } } };
      if (request.method === "ping") return { jsonrpc: "2.0", id: request.id, result: {} };
      if (request.method === "tools/list") return { jsonrpc: "2.0", id: request.id, result: { tools } };
      if (request.method === "resources/list") { const entities = await this.knowledge.search({ text: "", limit: 100 }); return { jsonrpc: "2.0", id: request.id, result: { resources: entities.items.map(item => ({ uri: `context-fabric://entity/${item.id}`, name: item.name, mimeType: "application/json", description: item.kind })) } }; }
      if (request.method === "resources/read") { const uri = String(request.params?.uri ?? ""), prefix = "context-fabric://entity/"; if (!uri.startsWith(prefix)) throw new Error("Unknown resource URI"); const value = await this.knowledge.inspect({ id: uri.slice(prefix.length) }); return { jsonrpc: "2.0", id: request.id, result: { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(value) }] } }; }
      if (request.method === "tools/call") {
        const name = String(request.params?.name ?? ""), args = (request.params?.arguments ?? {}) as Record<string, unknown>;
        let value: unknown;
        if (name === "search") value = await this.knowledge.search({ text: String(args.query ?? ""), ...(typeof args.limit === "number" ? { limit: args.limit } : {}), ...(Array.isArray(args.kinds) ? { kinds: args.kinds.map(String) } : {}), ...(typeof args.confidenceMin === "number" ? { confidenceMin: args.confidenceMin } : {}) });
        else if (name === "inspect") value = await this.knowledge.inspect({ id: String(args.entityId ?? "") });
        else if (name === "source") value = await this.knowledge.source({ id: String(args.artifactId ?? "") });
        else if (name === "context") value = await this.knowledge.context({ query: String(args.query ?? ""), ...(typeof args.mode === "string" ? { mode: args.mode as "compact" | "standard" | "deep" } : {}), ...(typeof args.consumer === "string" ? { consumer: args.consumer as "coding" | "architecture" | "human" } : {}) });
        else if (name === "architecture") value = await this.knowledge.architecture();
        else if (name === "trace") value = await this.knowledge.trace({ startId: String(args.startId ?? ""), ...(typeof args.endId === "string" ? { endId: args.endId } : {}), ...(typeof args.maxDepth === "number" ? { maxDepth: args.maxDepth } : {}) });
        else throw new Error(`Unknown tool: ${name}`);
        return { jsonrpc: "2.0", id: request.id, result: { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value } };
      }
      return { jsonrpc: "2.0", id: request.id, error: { code: -32601, message: `Method not found: ${request.method}` } };
    } catch (error) { return { jsonrpc: "2.0", id: request.id, error: { code: -32603, message: error instanceof Error ? error.message : String(error) } }; }
  }

  listenStdio(): void {
    const lines = readline.createInterface({ input: process.stdin });
    lines.on("line", line => { void this.handle(JSON.parse(line) as RpcRequest).then(response => { if (response) process.stdout.write(`${JSON.stringify(response)}\n`); }); });
  }

  listenHttp(port = 7341, host = "127.0.0.1") {
    const server = createServer((request, response) => void this.http(request, response));
    server.listen(port, host); return server;
  }
  private async http(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method === "GET" && request.url === "/health") { response.writeHead(200, { "content-type": "application/json" }); response.end('{"status":"ready"}'); return; }
    if (request.method !== "POST" || request.url !== "/mcp") { response.writeHead(404); response.end(); return; }
    const chunks: Buffer[] = []; let bytes = 0;
    for await (const chunk of request) {
      const buffer = Buffer.from(chunk); bytes += buffer.byteLength;
      if (bytes > MAX_HTTP_REQUEST_BYTES) { response.writeHead(413, { "content-type": "application/json", connection: "close" }); response.end('{"error":"MCP request exceeds the 1 MiB limit"}'); return; }
      chunks.push(buffer);
    }
    try { const result = await this.handle(JSON.parse(Buffer.concat(chunks).toString("utf8")) as RpcRequest); response.writeHead(200, { "content-type": "application/json" }); response.end(JSON.stringify(result ?? {})); }
    catch (error) { response.writeHead(400, { "content-type": "application/json" }); response.end(JSON.stringify({ error: String(error) })); }
  }
}
