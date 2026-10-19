import { createRandom, healthyPlans, toScenario } from './sessions.js';

const random = createRandom(1);

export const scenario = toScenario(healthyPlans(random), random);
