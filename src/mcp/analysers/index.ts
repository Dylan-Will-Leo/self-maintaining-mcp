import type { Analyser } from '../analyser.js';
import { createApiKeysAnalyser } from './api-keys.js';
import { createChainingPatternsAnalyser } from './chaining-patterns.js';
import { createContextFootprintAnalyser } from './context-footprint.js';
import { createDangerousPermissionsAnalyser } from './dangerous-permissions.js';
import { createExpiredPermissionsAnalyser } from './expired-permissions.js';
import { createInputInjectionAnalyser } from './input-injection.js';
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
import { createTransportExposureAnalyser } from './transport-exposure.js';
import { createUnusedPermissionsAnalyser } from './unused-permissions.js';
import { createUnusedToolsAnalyser } from './unused-tools.js';
import { createUsageAnomalyAnalyser } from './usage-anomaly.js';

export const phase1Analysers = (): Analyser[] => [
  createUnusedToolsAnalyser(),
  createToolPerformanceAnalyser(),
  createExpiredPermissionsAnalyser(),
  createDangerousPermissionsAnalyser(),
  createUnusedPermissionsAnalyser(),
  createRugPullAnalyser(),
];

export const phase2Analysers = (): Analyser[] => [
  createToolSchemaAnalyser(),
  createOverusedToolsAnalyser(),
  createToolConfusionAnalyser(),
  createContextFootprintAnalyser(),
  createMiddlewareAuditAnalyser(),
  createApiKeysAnalyser(),
  createTransportExposureAnalyser(),
  createSecretExposureAnalyser(),
];

export const phase3Analysers = (): Analyser[] => [
  createToolNamingAnalyser(),
  createToolOverlapAnalyser(),
  createChainingPatternsAnalyser(),
  createMissingToolsAnalyser(),
  createPromptInjectionAnalyser(),
  createUsageAnomalyAnalyser(),
  createInputInjectionAnalyser(),
];

export const defaultAnalysers = (): Analyser[] => [...phase1Analysers(), ...phase2Analysers(), ...phase3Analysers()];
