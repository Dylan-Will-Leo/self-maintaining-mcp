import { describe, expect, it } from 'vitest';
import { grantCovers, isGrantExpired, type Grant } from './permission-file.js';

const aGrant = (overrides: Partial<Grant> = {}): Grant => ({ userId: 'alice', scopes: ['tools:get_order'], ...overrides });

describe('grantCovers', () => {
  it.each([
    ['tools:get_order', 'get_order', true],
    ['tools:*', 'get_order', true],
    ['tools:list_orders', 'get_order', false],
    ['tools:get_', 'get_order', false],
    ['admin', 'get_order', false],
  ])('grantCovers_scope%sForTool%s_returns%s', (scope, tool, expected) => {
    expect(grantCovers(aGrant({ scopes: [scope] }), tool)).toBe(expected);
  });

  it('grantCovers_noScopes_returnsFalse', () => {
    expect(grantCovers(aGrant({ scopes: [] }), 'get_order')).toBe(false);
  });
});

describe('isGrantExpired', () => {
  const now = new Date('2026-10-01T00:00:00.000Z');

  it.each([
    ['2026-10-01T00:00:00.001Z', false],
    ['2026-10-01T00:00:00.000Z', true],
    ['2026-09-30T23:59:59.999Z', true],
  ])('isGrantExpired_expires%s_returns%s', (expires, expected) => {
    expect(isGrantExpired(aGrant({ expires }), now)).toBe(expected);
  });

  it('isGrantExpired_noExpiry_returnsFalse', () => {
    expect(isGrantExpired(aGrant(), now)).toBe(false);
  });
});
