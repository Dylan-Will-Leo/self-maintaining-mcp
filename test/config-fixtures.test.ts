import { describe, expect, it } from 'vitest';
import { loadConfigFixture, loadUsageLogFixture } from './fixtures.js';

describe('loadConfigFixture', () => {
  it('loadConfigFixture_healthy_parsesAllThreeFiles', async () => {
    const { config, permissions, toolSnapshot } = await loadConfigFixture('healthy');

    expect(config.name).toBe('orders');
    expect(permissions.grants.map((g) => g.userId)).toEqual(['alice', 'support-bot']);
    expect(toolSnapshot.tools.map((t) => t.name)).toEqual(['get_order', 'list_orders', 'create_refund', 'delete_order']);
  });

  it('loadConfigFixture_healthy_isLeastPrivilegeAndUnexpired', async () => {
    const { permissions } = await loadConfigFixture('healthy');

    const scopes = permissions.grants.flatMap((g) => g.scopes);
    expect(scopes.filter((s) => s.includes('*'))).toEqual([]);
    expect(permissions.grants.filter((g) => g.expires !== undefined)).toEqual([]);
    expect(permissions.grants.find((g) => g.userId === 'support-bot')?.scopes).toEqual([
      'tools:get_order',
      'tools:list_orders',
    ]);
  });

  it('loadConfigFixture_unknownFixture_rejects', async () => {
    await expect(loadConfigFixture('does-not-exist')).rejects.toThrow(/ENOENT/);
  });
});

describe('loadUsageLogFixture', () => {
  it('loadUsageLogFixture_unknownFixture_rejects', async () => {
    await expect(loadUsageLogFixture('does-not-exist')).rejects.toThrow(/ENOENT/);
  });
});
