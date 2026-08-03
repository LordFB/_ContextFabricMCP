export {};
declare global {
  interface Window { contextFabric: {
    windowControls: {
      minimize(): Promise<void>;
      toggleMaximize(): Promise<boolean>;
      close(): Promise<void>;
      isMaximized(): Promise<boolean>;
      onMaximizedChanged(callback: (maximized: boolean) => void): () => void;
    };
    project(): Promise<{ id: string; name: string; rootPath: string; dataDir: string; workerConcurrency: number; maxWorkerConcurrency: number }>;
    mcpStatus(): Promise<{ status: "starting" | "ready" | "failed" | "stopped"; host: string; port?: number; url?: string; healthUrl?: string; error?: string }>;
    chooseWorkingDirectory(): Promise<{ id: string; name: string; rootPath: string; dataDir: string; workerConcurrency: number; maxWorkerConcurrency: number }>;
    chooseDataDirectory(): Promise<{ id: string; name: string; rootPath: string; dataDir: string; workerConcurrency: number; maxWorkerConcurrency: number }>;
    health(): Promise<{ status: string; entities: number }>;
    search(query: string): Promise<{ items: Array<{ id: string; kind: string; name: string }> }>;
    sync(): Promise<{ discovered: number; indexed: number; unchanged: number; deleted: number }>;
    architecture(): Promise<Record<string, unknown[]>>;
    sources(): Promise<Array<Record<string, unknown>>>;
    domain(): Promise<Record<string, unknown[]>>;
    annotate(target: Record<string, string>, type: string, value: unknown, author?: string): Promise<Record<string, unknown>>;
    design(): Promise<Record<string, unknown[]>>;
    inspect(id: string): Promise<Record<string, unknown>>;
    source(id: string): Promise<Record<string, unknown> | null>;
    context(query: string, mode?: "compact" | "standard" | "deep"): Promise<Record<string, unknown>>;
    runtime(): Promise<Record<string, unknown[]>>;
    trace(request: { startId: string; endId?: string; maxDepth?: number }): Promise<Record<string, unknown>>;
    quality(): Promise<Record<string, unknown>>;
    operations(): Promise<Record<string, unknown>>;
    overview(): Promise<Record<string, unknown>>;
    live(): Promise<Record<string, unknown>>;
    liveGraphPage(before?: { updatedAt: string; id: string }): Promise<Record<string, unknown>>;
    setResourceProfile(profile: "shadow" | "performance"): Promise<{ profile: "shadow" | "performance" }>;
    setWorkerConcurrency(value: number): Promise<{ id: string; name: string; rootPath: string; dataDir: string; workerConcurrency: number; maxWorkerConcurrency: number }>;
    clearAllData(): Promise<{ reset: true }>;
    onActivity(callback: (activity: Record<string, unknown>) => void): () => void;
    providers(): Promise<Array<Record<string, unknown>>>;
    reasoningSettings(): Promise<{ enabled: boolean; preferredProvider: string }>;
    setReasoningSettings(enabled: boolean, preferredProvider?: string): Promise<void>;
    configureOAuthProvider(input: { name: string; endpoint: string; model: string; clientId: string; deviceAuthorizationEndpoint: string; tokenEndpoint: string; scopes?: string; audience?: string }): Promise<Array<Record<string, unknown>>>;
    beginProviderLogin(providerId: string): Promise<{ loginId: string; userCode: string; verificationUri: string; verificationUriComplete?: string; expiresAt: number; intervalMs: number }>;
    pollProviderLogin(loginId: string): Promise<{ status: "pending" | "connected"; message?: string; retryAfterMs?: number }>;
    logoutProvider(providerId: string): Promise<void>;
    setSourceEnabled(id: string, enabled: boolean): Promise<void>;
    removeSource(id: string): Promise<void>;
    reindexArtifact(id: string): Promise<Record<string, unknown>>;
    reindexSource(id: string): Promise<Record<string, unknown>>;
    rebuild(): Promise<Record<string, unknown>>;
  } }
}
