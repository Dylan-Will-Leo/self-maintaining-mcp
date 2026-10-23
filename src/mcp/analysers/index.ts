import type { Analyser } from '../analyser.js';
import { createApiKeysAnalyser } from './api-keys.js';
import { createContextFootprintAnalyser } from './context-footprint.js';
import { createDangerousPermissionsAnalyser } from './dangerous-permissions.js';
import { createExpiredPermissionsAnalyser } from './expired-permissions.js';
import { createMiddlewareAuditAnalyser } from './middleware-audit.js';
import { createOverusedToolsAnalyser } from './overused-tools.js';
import { createRugPullAnalyser } from './rug-pull.js';
import { createSecretExposureAnalyser } from './secret-exposure.js';
import { createToolConfusionAnalyser } from './tool-confusion.js';
import { createToolPerformanceAnalyser } from './tool-performance.js';
import { createToolSchemaAnalyser } from './tool-schema.js';
import { createTransportExposureAnalyser } from './transport-exposure.js';
import { createUnusedPermissionsAnalyser } from './unused-permissions.js';
import { createUnusedToolsAnalyser } from './unused-tools.js';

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

export const defaultAnalysers = (): Analyser[] => [...phase1Analysers(), ...phase2Analysers()];
