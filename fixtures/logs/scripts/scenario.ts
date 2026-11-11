export type Call = { readonly tool: string; readonly args: Readonly<Record<string, unknown>> };

export type Step = Call & {
  readonly at: string;
  readonly userId: string;
  readonly sessionId: string;
  readonly clientName: string;
  readonly latencyMs: number;
};

// server is the mcp/ fixture the scenario runs against, healthy when left out.
export type Scenario = { readonly timeoutMs: number; readonly steps: readonly Step[]; readonly server?: string };
