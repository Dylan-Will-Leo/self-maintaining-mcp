import { describe, expect, it } from 'vitest';
import { ApiAnalyserNameSchema } from '../api/index.js';
import { AnalyserNameSchema } from '../mcp/index.js';
import { ROUTES, SPECIALIST_NAMES } from './routing.js';

describe('ROUTES', () => {
  it('ROUTES_everyAnalyserName_routesToOneSpecialistOrNeedsPerson', () => {
    expect(Object.keys(ROUTES).sort()).toEqual([...AnalyserNameSchema.options, ...ApiAnalyserNameSchema.options].sort());
    for (const route of Object.values(ROUTES)) {
      expect([...SPECIALIST_NAMES, 'needs-person']).toContain(route);
    }
  });

  it.each([
    'removed-operations',
    'breaking-requests',
    'breaking-responses',
    'auth-changes',
    'deprecated-operations',
    'renamed-operations',
    'changelog-review',
    'spec-drift',
    'deprecation-headers',
  ] as const)('ROUTES_%s_routesToApiCompatibility', (analyser) => {
    expect(ROUTES[analyser]).toBe('api-compatibility');
  });

  it.each(['new-operations', 'new-fields', 'undocumented-operations'] as const)('ROUTES_%s_routesToApiCoverage', (analyser) => {
    expect(ROUTES[analyser]).toBe('api-coverage');
  });
});
