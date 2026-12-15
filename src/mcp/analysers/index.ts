import type { AdaptSettings } from '../adapt-settings.js';
import type { Analyser } from '../analyser.js';
import { createApiKeysAnalyser } from './api-keys.js';
import { createChainingPatternsAnalyser } from './chaining-patterns.js';
import { createContextFootprintAnalyser } from './context-footprint.js';
import { createDangerousPermissionsAnalyser } from './dangerous-permissions.js';
import { createExpiredPermissionsAnalyser } from './expired-permissions.js';
import { createInputInjectionAnalyser } from './input-injection.js';
import { createMcpOAuthAnalyser } from './mcp-oauth.js';
import { createMiddlewareAuditAnalyser } from './middleware-audit.js';
import { createMissingToolsAnalyser } from './missing-tools.js';
import { createOverusedToolsAnalyser } from './overused-tools.js';
import { createPromptInjectionAnalyser } from './prompt-injection.js';
import { createRugPullAnalyser } from './rug-pull.js';
import { createSecretExposureAnalyser } from './secret-exposure.js';
import { createToolConfusionAnalyser } from './tool-confusion.js';
import { createToolNamingAnalyser } from './tool-naming.js';
import { createToolOverlapAnalyser } from './tool-overlap.js';
import { createToolPerformanceAnalyser } from './tool-performance.js';
import { createToolSchemaAnalyser } from './tool-schema.js';
import { createToolShadowingAnalyser } from './tool-shadowing.js';
import { createTransportExposureAnalyser } from './transport-exposure.js';
import { createUnusedPermissionsAnalyser } from './unused-permissions.js';
import { createUnusedToolsAnalyser } from './unused-tools.js';
import { createUsageAnomalyAnalyser } from './usage-anomaly.js';

export const phase1Analysers = ({ analysers, report }: AdaptSettings): Analyser[] => [
  createUnusedToolsAnalyser(analysers['unused-tools']),
  createToolPerformanceAnalyser(analysers['tool-performance']),
  createExpiredPermissionsAnalyser(analysers['expired-permissions']),
  createDangerousPermissionsAnalyser(analysers['dangerous-permissions']),
  createUnusedPermissionsAnalyser(analysers['unused-permissions']),
  createRugPullAnalyser(analysers['rug-pull'], report),
];

export const phase2Analysers = ({ analysers, report }: AdaptSettings): Analyser[] => [
  createToolSchemaAnalyser(analysers['tool-schema']),
  createOverusedToolsAnalyser(analysers['overused-tools']),
  createToolConfusionAnalyser(analysers['tool-confusion']),
  createContextFootprintAnalyser(analysers['context-footprint']),
  createMiddlewareAuditAnalyser(analysers['middleware-audit']),
  createApiKeysAnalyser(analysers['api-keys'], report),
  createTransportExposureAnalyser(analysers['transport-exposure']),
  createSecretExposureAnalyser(analysers['secret-exposure']),
];

export const phase3Analysers = ({ analysers, report }: AdaptSettings): Analyser[] => [
  createToolNamingAnalyser(),
  createToolOverlapAnalyser(),
  createChainingPatternsAnalyser(analysers['chaining-patterns']),
  createMissingToolsAnalyser(),
  createPromptInjectionAnalyser(analysers['prompt-injection'], report),
  createUsageAnomalyAnalyser(analysers['usage-anomaly']),
  createInputInjectionAnalyser(analysers['input-injection']),
];

export const phase4Analysers = ({ analysers }: AdaptSettings): Analyser[] => [createMcpOAuthAnalyser(analysers['mcp-oauth'])];

export const phase5Analysers = ({ analysers }: AdaptSettings): Analyser[] => [createToolShadowingAnalyser(analysers['tool-shadowing'])];

export const defaultAnalysers = (settings: AdaptSettings): Analyser[] => [
  ...phase1Analysers(settings),
  ...phase2Analysers(settings),
  ...phase3Analysers(settings),
  ...phase4Analysers(settings),
  ...phase5Analysers(settings),
];
