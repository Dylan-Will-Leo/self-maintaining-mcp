import type { SpecAnalyser } from '../spec-analyser.js';
import type { SpecSettings } from '../spec-settings.js';
import { createAuthChangesAnalyser } from './auth-changes.js';
import { createBreakingRequestsAnalyser } from './breaking-requests.js';
import { createBreakingResponsesAnalyser } from './breaking-responses.js';
import { createDeprecatedOperationsAnalyser } from './deprecated-operations.js';
import { createNewFieldsAnalyser } from './new-fields.js';
import { createNewOperationsAnalyser } from './new-operations.js';
import { createRemovedOperationsAnalyser } from './removed-operations.js';
import { createRenamedOperationsAnalyser } from './renamed-operations.js';

export const phase1SpecAnalysers = ({ analysers: s }: SpecSettings): SpecAnalyser[] => [
  createRemovedOperationsAnalyser(s['removed-operations']),
  createBreakingRequestsAnalyser(s['breaking-requests']),
  createBreakingResponsesAnalyser(s['breaking-responses']),
  createAuthChangesAnalyser(s['auth-changes']),
  createDeprecatedOperationsAnalyser(s['deprecated-operations']),
  createRenamedOperationsAnalyser(s['renamed-operations']),
  createNewOperationsAnalyser(s['new-operations']),
  createNewFieldsAnalyser(s['new-fields']),
];
