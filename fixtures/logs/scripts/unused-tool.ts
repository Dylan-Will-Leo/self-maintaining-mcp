import { createRandom, healthyPlans, toScenario } from './sessions.js';

const random = createRandom(2);

export const scenario = toScenario(healthyPlans(random, { excludeTools: ['delete_order'] }), random);
