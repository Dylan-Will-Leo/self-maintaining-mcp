import { describe, expect, it } from 'vitest';
import { AnalyserNameSchema } from '../mcp/index.js';
import { ROUTES, SPECIALIST_NAMES } from './routing.js';

describe('ROUTES', () => {
  it('ROUTES_everyAnalyserName_routesToOneSpecialistOrNeedsPerson', () => {
    expect(Object.keys(ROUTES).sort()).toEqual([...AnalyserNameSchema.options].sort());
    for (const route of Object.values(ROUTES)) {
      expect([...SPECIALIST_NAMES, 'needs-person']).toContain(route);
    }
  });
});
