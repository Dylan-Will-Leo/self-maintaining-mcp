import { createHash } from 'node:crypto';
import type { AnalyserName, Finding, FindingMethod } from './finding.js';

// Rule ids leave the method out so they stay the same as before model steps existed.
export const findingId = (analyser: AnalyserName, target: Finding['target'], method: FindingMethod = 'rules'): string =>
  createHash('sha256')
    .update(method === 'rules' ? `${analyser}:${target.kind}:${target.name}` : `${analyser}:${method}:${target.kind}:${target.name}`)
    .digest('hex')
    .slice(0, 16);
