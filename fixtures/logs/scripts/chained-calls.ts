import { isDeepStrictEqual } from 'node:util';
import type { Call } from './scenario.js';
import { createRandom, DELETE_CALL, healthyPlans, toScenario } from './sessions.js';

const random = createRandom(6);

const CHAIN: readonly Call[] = [
  { tool: 'list_orders', args: { status: 'open' } },
  { tool: 'get_order', args: { orderId: 'ord_1001' } },
  { tool: 'create_refund', args: { orderId: 'ord_1001', amountCents: 500 } },
];

const isInChain = (call: Call) => CHAIN.some((link) => isDeepStrictEqual(link, call));

// Sessions that delete in healthy keep the delete, so delete_order stays used.
const aliceCalls = (calls: readonly Call[]): Call[] => {
  const others = calls.filter((call) => !isInChain(call) && call !== DELETE_CALL);
  return calls.includes(DELETE_CALL) ? [...CHAIN, ...others.slice(0, 1), DELETE_CALL] : [...CHAIN, ...others.slice(0, 2)];
};

const plans = healthyPlans(random).map((plan) => (plan.userId === 'alice' ? { ...plan, calls: aliceCalls(plan.calls) } : plan));

export const scenario = toScenario(plans, random);
