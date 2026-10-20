import type { Call } from './scenario.js';
import { createRandom, healthyPlans, toScenario } from './sessions.js';

const random = createRandom(5);

const CONFUSION: readonly Call[] = [
  { tool: 'get_order', args: { order_id: 'ord_1001' } },
  { tool: 'get_order', args: { orderId: 1001 } },
  { tool: 'list_orders', args: { limit: 5 } },
];

const plans = healthyPlans(random).map((plan, i) => (i % 4 === 0 ? { ...plan, calls: [...CONFUSION, ...plan.calls] } : plan));

export const scenario = toScenario(plans, random);
