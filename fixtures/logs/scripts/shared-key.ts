import { createRandom, healthyPlans, toScenario } from './sessions.js';

const random = createRandom(10);

let supportBotSessions = 0;
const plans = healthyPlans(random).map((plan) =>
  plan.userId === 'support-bot' && supportBotSessions++ % 2 === 1 ? { ...plan, clientName: 'ci-runner' } : plan,
);

export const scenario = toScenario(plans, random);
