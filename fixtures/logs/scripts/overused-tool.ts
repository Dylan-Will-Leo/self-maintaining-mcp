import { createRandom, DELETE_CALL, healthyPlans, READ_CALLS, toScenario } from './sessions.js';

const random = createRandom(3);

const GET_ORDERS = READ_CALLS.filter((call) => call.tool === 'get_order');

// Sessions that delete in healthy keep the delete, so delete_order stays used.
const plans = healthyPlans(random).map((plan) => {
  const other = plan.calls.includes(DELETE_CALL) ? DELETE_CALL : plan.calls.find((call) => call.tool !== 'get_order');
  const [first, second] = random.shuffle(GET_ORDERS);
  const gets = first && second ? [first, first, second, first] : [];
  return { ...plan, calls: other ? [...gets, other] : gets };
});

export const scenario = toScenario(plans, random);
