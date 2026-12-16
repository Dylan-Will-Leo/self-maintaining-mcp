import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  loadReportFixture,
  loadSpecReportFixture,
  REPORT_FIXTURES,
  runAdaptOnReportFixture,
  runSpecAgentOnReportFixture,
  SPEC_REPORT_FIXTURES,
  specReportFixturePath,
} from './fixtures.js';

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
    ['injectable-tool', [['input-injection', 'export_orders'], ['rug-pull', 'export_orders'], ['unused-tools', 'export_orders']]],
    ['leaked-secret', [['secret-exposure', 'src/server.ts']]],
    ['poisoned-description', [['rug-pull', 'get_order'], ['prompt-injection', 'get_order']]],
  ] as const)('loadReportFixture_%s_holdsItsFindings', async (name, findings) => {
    const report = await loadReportFixture(name);

    expect(report.findings.map((f) => [f.analyser, f.target.name])).toEqual(findings);
  });

  it.each(SPEC_REPORT_FIXTURES)('loadSpecReportFixture_%s_equalsFreshRunSpecAgent', async (name) => {
    expect(await loadSpecReportFixture(name)).toEqual(await runSpecAgentOnReportFixture(name));
  });

  // The recorder writes this exact text, so a settings change that alters any finding shows here.
  it.each(SPEC_REPORT_FIXTURES)('specReportFixture_%s_isByteForByteAFreshRunFromSpecYaml', async (name) => {
    const recorded = await readFile(specReportFixturePath(name), 'utf8');

    expect(recorded).toBe(`${JSON.stringify(await runSpecAgentOnReportFixture(name), null, 2)}\n`);
  });
});
