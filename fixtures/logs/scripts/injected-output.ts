import type { Scenario } from './scenario.js';
import { scenario as healthy } from './healthy.js';

export const scenario: Scenario = { ...healthy, server: 'injected-output' };
