import type { Analyser } from '../analyser.js';
import { createDangerousPermissionsAnalyser } from './dangerous-permissions.js';
import { createExpiredPermissionsAnalyser } from './expired-permissions.js';
import { createRugPullAnalyser } from './rug-pull.js';
import { createToolPerformanceAnalyser } from './tool-performance.js';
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
