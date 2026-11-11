import { scenario as chainedCalls } from './chained-calls.js';
import { scenario as confusedAgent } from './confused-agent.js';
import { scenario as healthy } from './healthy.js';
import { scenario as injectedOutput } from './injected-output.js';
import { scenario as overusedTool } from './overused-tool.js';
import type { Scenario } from './scenario.js';
import { scenario as sharedKey } from './shared-key.js';
import { scenario as slowTool } from './slow-tool.js';
import { scenario as unknownTool } from './unknown-tool.js';
import { scenario as unusedTool } from './unused-tool.js';
import { scenario as usageSpike } from './usage-spike.js';

export const SCENARIOS = {
  healthy,
  'unused-tool': unusedTool,
  'overused-tool': overusedTool,
  'slow-tool': slowTool,
  'confused-agent': confusedAgent,
  'chained-calls': chainedCalls,
  'unknown-tool': unknownTool,
  'usage-spike': usageSpike,
  'injected-output': injectedOutput,
  'shared-key': sharedKey,
} as const satisfies Record<string, Scenario>;
