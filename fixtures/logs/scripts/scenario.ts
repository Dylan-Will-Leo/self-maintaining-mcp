export type Call = { readonly tool: string; readonly args: Readonly<Record<string, unknown>> };

export type Step = Call & {
  readonly at: string;
  readonly userId: string;
  readonly sessionId: string;
  readonly latencyMs: number;
};

export type Scenario = { readonly timeoutMs: number; readonly steps: readonly Step[] };
