import type { Server } from "node:http";
import type { KnowledgeApi } from "../../core/knowledge-api.js";
import { McpServer } from "../../mcp/server.js";

export interface DesktopMcpStatus {
  status: "starting" | "ready" | "failed" | "stopped";
  host: "127.0.0.1";
  port?: number;
  url?: string;
  healthUrl?: string;
  error?: string;
}

export class DesktopMcpHost {
  private server: Server | undefined;
  private current: DesktopMcpStatus = { status: "stopped", host: "127.0.0.1" };

  status(): DesktopMcpStatus { return { ...this.current }; }

  async start(knowledge: KnowledgeApi, preferredPort = 7341): Promise<DesktopMcpStatus> {
    await this.stop();
    this.current = { status: "starting", host: "127.0.0.1" };
    const ports = preferredPort === 0 ? [0] : Array.from({ length: 10 }, (_, index) => preferredPort + index);
    for (const port of ports) {
      try {
        const server = await this.listen(knowledge, port);
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("MCP server did not expose a TCP address");
        this.server = server;
        const url = `http://127.0.0.1:${address.port}/mcp`;
        this.current = { status: "ready", host: "127.0.0.1", port: address.port, url, healthUrl: `http://127.0.0.1:${address.port}/health` };
        server.once("close", () => { if (this.server === server) { this.server = undefined; this.current = { status: "stopped", host: "127.0.0.1" }; } });
        return this.status();
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EADDRINUSE" && port !== ports.at(-1)) continue;
        this.current = { status: "failed", host: "127.0.0.1", error: error instanceof Error ? error.message : String(error) };
        return this.status();
      }
    }
    return this.status();
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    this.current = { status: "stopped", host: "127.0.0.1" };
    if (!server) return;
    await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
  }

  closeNow(): void {
    const server = this.server;
    this.server = undefined;
    this.current = { status: "stopped", host: "127.0.0.1" };
    if (server) { server.close(); server.closeAllConnections(); }
  }

  private listen(knowledge: KnowledgeApi, port: number): Promise<Server> {
    return new Promise((resolve, reject) => {
      const server = new McpServer(knowledge).listenHttp(port, "127.0.0.1");
      const onError = (error: Error) => { server.off("listening", onListening); reject(error); };
      const onListening = () => { server.off("error", onError); resolve(server); };
      server.once("error", onError);
      server.once("listening", onListening);
    });
  }
}
