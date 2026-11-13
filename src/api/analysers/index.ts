import type { SpecAnalyser } from '../spec-analyser.js';
import { createAuthChangesAnalyser } from './auth-changes.js';
import { createBreakingRequestsAnalyser } from './breaking-requests.js';
import { createBreakingResponsesAnalyser } from './breaking-responses.js';
import { createDeprecatedOperationsAnalyser } from './deprecated-operations.js';
import { createNewFieldsAnalyser } from './new-fields.js';
import { createNewOperationsAnalyser } from './new-operations.js';
import { createRemovedOperationsAnalyser } from './removed-operations.js';
import { createRenamedOperationsAnalyser } from './renamed-operations.js';

export const phase1SpecAnalysers = (): SpecAnalyser[] => [
  createRemovedOperationsAnalyser(),
  createBreakingRequestsAnalyser(),
  createBreakingResponsesAnalyser(),
  createAuthChangesAnalyser(),
  createDeprecatedOperationsAnalyser(),
  createRenamedOperationsAnalyser(),
  createNewOperationsAnalyser(),
  createNewFieldsAnalyser(),
];
