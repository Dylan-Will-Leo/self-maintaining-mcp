import { createRandom, healthyPlans, READ_CALLS, toScenario } from './sessions.js';

const random = createRandom(3);

const GET_ORDERS = READ_CALLS.filter((call) => call.tool === 'get_order');

const plans = healthyPlans(random).map((plan) => {
  const [other] = plan.calls.filter((call) => call.tool !== 'get_order');
  const [first, second] = random.shuffle(GET_ORDERS);
  const gets = first && second ? [first, first, second, first] : [];
  return { ...plan, calls: other ? [...gets, other] : gets };
});

export const scenario = toScenario(plans, random);
