import { createRandom, healthyPlans, toScenario } from './sessions.js';

const random = createRandom(7);

const ORDER_IDS = ['ord_1001', 'ord_1002', 'ord_1003'];

const plans = healthyPlans(random).map((plan, i) =>
  i % 4 === 1 ? { ...plan, calls: [...plan.calls, { tool: 'cancel_order', args: { orderId: ORDER_IDS[i % 3] } }] } : plan,
);

export const scenario = toScenario(plans, random);
