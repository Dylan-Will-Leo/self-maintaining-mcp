import { describe, expect, it } from 'vitest';
import { loadReportFixture, REPORT_FIXTURES, runAdaptOnReportFixture } from './fixtures.js';

describe('report fixtures', () => {
  it.each(REPORT_FIXTURES)('loadReportFixture_%s_equalsFreshRunAdapt', async (name) => {
    expect(await loadReportFixture(name)).toEqual(await runAdaptOnReportFixture(name));
  });

  it.each([
    ['loose-schema', [['rug-pull', 'list_orders'], ['tool-schema', 'list_orders']]],
    ['slow-tool', [['tool-performance', 'list_orders']]],
    ['overused-tool', [['overused-tools', 'get_order']]],
    ['expired-grant', [['middleware-audit', 'withUsage'], ['expired-permissions', 'alice']]],
    ['wildcard-grant', [['dangerous-permissions', 'support-bot']]],
    ['unused-grant', [['unused-permissions', 'bob']]],
    ['weak-api-keys', [['api-keys', 'auth.keysInQuery'], ['api-keys', 'auth.maxKeyAgeDays']]],
    ['exposed-transport', [['transport-exposure', 'http.allowedOrigins'], ['transport-exposure', 'http.host']]],
    ['no-rate-limit', [['middleware-audit', 'rateLimit']]],
  ] as const)('loadReportFixture_%s_holdsItsFindings', async (name, findings) => {
    const report = await loadReportFixture(name);

    expect(report.findings.map((f) => [f.analyser, f.target.name])).toEqual(findings);
  });
});
