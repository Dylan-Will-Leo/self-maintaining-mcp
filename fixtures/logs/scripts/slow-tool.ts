import { createRandom, healthyLatency, healthyPlans, toScenario } from './sessions.js';

const random = createRandom(4);

export const scenario = toScenario(healthyPlans(random), random, {
  timeoutMs: 8000,
  latencyMs: (call, r) =>
    call.tool !== 'list_orders' ? healthyLatency(call, r) : r.chance(0.12) ? r.int(8500, 9500) : r.int(4500, 7800),
});
