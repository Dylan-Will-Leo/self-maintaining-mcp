import { createHash } from 'node:crypto';
import type { AnalyserName, Finding } from './finding.js';

export const findingId = (analyser: AnalyserName, target: Finding['target']): string =>
  createHash('sha256').update(`${analyser}:${target.kind}:${target.name}`).digest('hex').slice(0, 16);
