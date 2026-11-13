import type { Call, Scenario, Step } from './scenario.js';

export type Random = {
  readonly int: (min: number, max: number) => number;
  readonly chance: (probability: number) => boolean;
  readonly shuffle: <T>(items: readonly T[]) => T[];
};

export function createRandom(seed: number): Random {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  return {
    int,
    chance: (probability) => next() < probability,
    shuffle: (items) =>
      items
        .map((item) => ({ item, key: next() }))
        .sort((a, b) => a.key - b.key)
        .map(({ item }) => item),
  };
}

export type SessionPlan = {
  readonly userId: 'alice' | 'support-bot';
  readonly start: string;
  readonly calls: readonly Call[];
  readonly gapSeconds?: readonly [number, number];
  readonly clientName?: string;
};

// One client per user unless a plan names another, so only a scenario that mixes clients shares a key.
const CLIENTS: Readonly<Record<SessionPlan['userId'], string>> = { alice: 'claude-code', 'support-bot': 'support-desk' };

export const READ_CALLS: readonly Call[] = [
  { tool: 'get_order', args: { orderId: 'ord_1001' } },
  { tool: 'get_order', args: { orderId: 'ord_1002' } },
  { tool: 'get_order', args: { orderId: 'ord_1003' } },
  { tool: 'list_orders', args: {} },
  { tool: 'list_orders', args: { status: 'open' } },
  { tool: 'list_orders', args: { status: 'shipped' } },
  { tool: 'list_orders', args: { status: 'refunded' } },
  { tool: 'list_orders', args: { limit: 1 } },
  { tool: 'list_orders', args: { limit: 3 } },
  { tool: 'list_orders', args: { status: 'open', limit: 1 } },
  { tool: 'list_orders', args: { status: 'shipped', limit: 1 } },
  { tool: 'list_orders', args: { cursor: '2' } },
];

export const REFUND_CALLS: readonly Call[] = [
  { tool: 'create_refund', args: { orderId: 'ord_1001', amountCents: 500 } },
  { tool: 'create_refund', args: { orderId: 'ord_1002', amountCents: 1200 } },
  { tool: 'create_refund', args: { orderId: 'ord_1003', amountCents: 2500 } },
];

export const DELETE_CALL: Call = { tool: 'delete_order', args: { orderId: 'ord_1003' } };

const SESSIONS = 40;
const ALICE_SESSIONS_PER_10 = 7;
const DEFAULT_GAP_SECONDS = [60, 240] as const;

const byTime = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const isoAt = (day: number, hour: number, minute: number) =>
  new Date(Date.UTC(2026, 8, day, hour, minute)).toISOString();

export type HealthyOptions = { readonly excludeTools?: readonly string[] };

export function healthyPlans(random: Random, { excludeTools = [] }: HealthyOptions = {}): SessionPlan[] {
  const allowed = (call: Call) => !excludeTools.includes(call.tool);
  return Array.from({ length: SESSIONS }, (_, i) => {
    const userId = i % 10 < ALICE_SESSIONS_PER_10 ? 'alice' : 'support-bot';
    const start = isoAt(1 + Math.floor((i * 29) / SESSIONS), random.int(8, 17), random.int(0, 59));
    const size = random.int(4, 6);
    if (userId === 'support-bot') {
      return { userId, start, calls: random.shuffle(READ_CALLS).slice(0, size) };
    }
    const withDelete = allowed(DELETE_CALL) && random.chance(0.4);
    const calls = random.shuffle([...READ_CALLS, ...REFUND_CALLS].filter(allowed)).slice(0, withDelete ? size - 1 : size);
    return { userId, start, calls: withDelete ? [...calls, DELETE_CALL] : calls };
  });
}

export type LatencyFn = (call: Call, random: Random) => number;

export const healthyLatency: LatencyFn = (_, random) => random.int(20, 250);

export function toScenario(
  plans: readonly SessionPlan[],
  random: Random,
  { latencyMs = healthyLatency, timeoutMs = 30_000 }: { latencyMs?: LatencyFn; timeoutMs?: number } = {},
): Scenario {
  const sorted = [...plans].sort((a, b) => byTime(a.start, b.start));
  const steps = sorted.flatMap((plan, i): Step[] => {
    const sessionId = `session-${String(i + 1).padStart(3, '0')}`;
    const [minGap, maxGap] = plan.gapSeconds ?? DEFAULT_GAP_SECONDS;
    let at = Date.parse(plan.start);
    return plan.calls.map((call, j) => {
      if (j > 0) at += random.int(minGap, maxGap) * 1000;
      return {
        ...call,
        at: new Date(at).toISOString(),
        userId: plan.userId,
        sessionId,
        clientName: plan.clientName ?? CLIENTS[plan.userId],
        latencyMs: latencyMs(call, random),
      };
    });
  });
  return { timeoutMs, steps: steps.sort((a, b) => byTime(a.at, b.at)) };
}
