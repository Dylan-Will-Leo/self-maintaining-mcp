import { isDeepStrictEqual } from 'node:util';
import type { Call } from './scenario.js';
import { createRandom, healthyPlans, toScenario } from './sessions.js';

const random = createRandom(6);

const CHAIN: readonly Call[] = [
  { tool: 'list_orders', args: { status: 'open' } },
  { tool: 'get_order', args: { orderId: 'ord_1001' } },
  { tool: 'create_refund', args: { orderId: 'ord_1001', amountCents: 500 } },
];

const isInChain = (call: Call) => CHAIN.some((link) => isDeepStrictEqual(link, call));

const plans = healthyPlans(random).map((plan) =>
  plan.userId === 'alice' ? { ...plan, calls: [...CHAIN, ...plan.calls.filter((call) => !isInChain(call)).slice(0, 2)] } : plan,
);

export const scenario = toScenario(plans, random);
