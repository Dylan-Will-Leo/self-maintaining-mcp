import { createRandom, healthyPlans, READ_CALLS, type SessionPlan, toScenario } from './sessions.js';

const random = createRandom(8);

const SPIKE_SESSIONS = 25;
const CALLS_PER_SPIKE_SESSION = 10;

const spike = Array.from(
  { length: SPIKE_SESSIONS },
  (_, i): SessionPlan => ({
    userId: 'support-bot',
    start: new Date(Date.UTC(2026, 8, 20, 14, i * 2)).toISOString(),
    calls: random.shuffle(READ_CALLS).slice(0, CALLS_PER_SPIKE_SESSION),
    gapSeconds: [5, 10],
  }),
);

export const scenario = toScenario([...healthyPlans(random), ...spike], random);
