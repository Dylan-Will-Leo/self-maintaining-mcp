import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { loadReportFixture, loadSpecReportFixture } from '../../../test/fixtures.js';
import type { RunCollectorsSummary } from '../../api/index.js';
import type { AdaptReport } from '../../mcp/index.js';
import { adaptSummary, renderAdaptSummary } from './adapt-summary.js';
import { renderCollectSummary } from './collect-summary.js';
import { renderSpecSummary, specSummary } from './spec-summary.js';
import { colourEnabled, terminalColumns } from './terminal.js';

const PLAIN = { colour: false, width: 100 };
const RED = '\u001b[31m';
const GREEN = '\u001b[32m';
const CYAN = '\u001b[36m';
const REPORT_PATH = '/demo/orders/reports/2026-09-30-adapt.md';

const reportWithDeadLetter = (report: AdaptReport): AdaptReport => ({
  ...report,
  deadLetters: [{ analyser: 'tool-naming', method: 'model', id: 'dl-1', reason: 'model timed out' }],
});

const reportWithFindings = (report: AdaptReport, copies: number): AdaptReport => ({
  ...report,
  findings: Array.from({ length: copies }, (_, i) => report.findings.map((finding) => ({ ...finding, id: `${finding.id}-${i}` }))).flat(),
});

const aCollectSummary = (): RunCollectorsSummary => ({
  collected: { 'spec-source': 1, 'sandbox-probe': 3, 'production-probe': 0, 'gateway-logs': 0 },
  skipped: [{ collector: 'sandbox-probe', subject: 'GET /orders/{orderId}', reason: 'no example' }],
  failed: [{ collector: 'gateway-logs', reason: 'access.jsonl line 3 is not JSON' }],
});

describe('adaptSummary', () => {
  it('adaptSummary_unpricedModelRun_saysUnpricedAndOrdersFindingsMostUrgentFirst', async () => {
    const report = await loadReportFixture('loose-schema');

    const summary = adaptSummary({ ...report, findings: report.findings.toReversed() }, { command: 'adapt', rulesOnly: false, reportPath: REPORT_PATH });

    expect(summary).toEqual({
      header: { command: 'adapt', parts: ['orders', '2026-09-01 → 2026-09-30'] },
      findings: report.findings,
      counts: [{ urgency: 'critical', count: 1 }, { urgency: 'low', count: 1 }],
      deadLetters: [],
      skipped: 5,
      cost: 'unpriced',
      reportPath: REPORT_PATH,
    });
  });

  it('adaptSummary_rulesOnly_notesItAndShowsNoCost', async () => {
    const summary = adaptSummary(await loadReportFixture('loose-schema'), { command: 'adapt', rulesOnly: true, reportPath: REPORT_PATH });

    expect(summary.header.note).toBe('rules only');
    expect(summary.cost).toBeUndefined();
  });

  it('adaptSummary_pricedRun_formatsTheCostToFourPlaces', async () => {
    const report = await loadReportFixture('loose-schema');
    const priced = { ...report, cost: { totalUsd: 0.00612, inputTokens: 1200, outputTokens: 300, calls: 2, byAnalyser: {} } };

    expect(adaptSummary(priced, { command: 'replay', rulesOnly: false, reportPath: REPORT_PATH }).cost).toBe('$0.0061');
  });
});

describe('specSummary', () => {
  it('specSummary_removedEndpoint_namesTheSpecVersionsAndCountsByUrgency', async () => {
    const summary = specSummary(await loadSpecReportFixture('v2-removed-endpoint'), { reportPath: REPORT_PATH });

    expect({ header: summary.header, counts: summary.counts, cost: summary.cost }).toEqual({
      header: { command: 'spec', parts: ['orders', 'Orders API 1.0.0 → 2.0.0'] },
      counts: [{ urgency: 'critical', count: 1 }],
      cost: undefined,
    });
  });
});

describe('renderAdaptSummary', () => {
  it('renderAdaptSummary_looseSchemaRulesOnly_listsFindingsByUrgencyWithTotalsAndPath', async () => {
    const report = await loadReportFixture('loose-schema');

    const text = renderAdaptSummary(report, { command: 'adapt', rulesOnly: true, reportPath: REPORT_PATH }, PLAIN);

    expect(text).toMatchInlineSnapshot(`
      "adapt · orders · 2026-09-01 → 2026-09-30 · rules only

        ● critical  rug-pull     list_orders changed since the tool snapshot approved 2026-08-15T00:00:00Z
        ● low       tool-schema  list_orders has 2 schema problems

        2 findings · 1 critical · 1 low   (5 analysers skipped)
        → /demo/orders/reports/2026-09-30-adapt.md"
    `);
  });

  it('renderAdaptSummary_healthy_saysNoFindings', async () => {
    const report = await loadReportFixture('healthy');

    const text = renderAdaptSummary(report, { command: 'adapt', rulesOnly: true, reportPath: REPORT_PATH }, PLAIN);

    expect(text).toMatchInlineSnapshot(`
      "adapt · orders · 2026-09-01 → 2026-09-30 · rules only

        ✓ no findings   (5 analysers skipped)
        → /demo/orders/reports/2026-09-30-adapt.md"
    `);
  });

  it('renderAdaptSummary_deadLetterWithModel_listsDeadLetterAndCost', async () => {
    const report = reportWithDeadLetter(await loadReportFixture('loose-schema'));
    const priced: AdaptReport = { ...report, cost: { totalUsd: 0.0061, inputTokens: 3000, outputTokens: 400, calls: 4, byAnalyser: {} } };

    const text = renderAdaptSummary(priced, { command: 'replay', rulesOnly: false, reportPath: REPORT_PATH }, PLAIN);

    expect(text).toMatchInlineSnapshot(`
      "replay · orders · 2026-09-01 → 2026-09-30

        ● critical  rug-pull     list_orders changed since the tool snapshot approved 2026-08-15T00:00:00Z
        ● low       tool-schema  list_orders has 2 schema problems
        ✗ dead letter  tool-naming · model · dl-1: model timed out

        2 findings · 1 critical · 1 low · 1 dead letter · $0.0061   (5 analysers skipped)
        → /demo/orders/reports/2026-09-30-adapt.md"
    `);
  });

  it('renderAdaptSummary_moreThanTenFindings_showsTheTenMostUrgentAndCountsTheRest', async () => {
    const report = reportWithFindings(await loadReportFixture('loose-schema'), 6);

    const lines = renderAdaptSummary(report, { command: 'adapt', rulesOnly: true, reportPath: REPORT_PATH }, PLAIN).split('\n');

    const findingLines = lines.filter((line) => line.startsWith('  ● '));
    expect(findingLines).toHaveLength(10);
    expect(findingLines.filter((line) => line.includes('critical'))).toHaveLength(6);
    expect(lines).toContain('  …and 2 more');
  });

  it('renderAdaptSummary_narrowTerminal_cutsTitlesToTheWidth', async () => {
    const report = await loadReportFixture('loose-schema');

    const lines = renderAdaptSummary(report, { command: 'adapt', rulesOnly: true, reportPath: REPORT_PATH }, { colour: false, width: 50 }).split('\n');

    expect(lines[2]).toBe('  ● critical  rug-pull     list_orders changed si…');
    expect(lines[3]).toBe('  ● low       tool-schema  list_orders has 2 sche…');
  });

  it.each(['loose-schema', 'healthy'] as const)('renderAdaptSummary_colourOn_%s_addsOnlyColourToThePlainText', async (fixture) => {
    const report = await loadReportFixture(fixture);
    const context = { command: 'adapt', rulesOnly: true, reportPath: REPORT_PATH } as const;

    const coloured = renderAdaptSummary(report, context, { colour: true, width: 100 });

    expect(stripVTControlCharacters(coloured)).toBe(renderAdaptSummary(report, context, PLAIN));
  });

  it('renderAdaptSummary_colourOn_coloursHeaderUrgencyArrowAndCleanResult', async () => {
    const context = { command: 'adapt', rulesOnly: true, reportPath: REPORT_PATH } as const;

    const withFindings = renderAdaptSummary(await loadReportFixture('loose-schema'), context, { colour: true, width: 100 });
    const clean = renderAdaptSummary(await loadReportFixture('healthy'), context, { colour: true, width: 100 });

    expect(withFindings).toContain(`${CYAN}adapt`);
    expect(withFindings).toContain(`${RED}● critical`);
    expect(withFindings).toContain(`${CYAN}→`);
    expect(clean).toContain(`${GREEN}✓ no findings`);
  });
});

describe('renderSpecSummary', () => {
  it('renderSpecSummary_removedEndpoint_namesTheSpecVersionsAndFinding', async () => {
    const report = await loadSpecReportFixture('v2-removed-endpoint');

    const text = renderSpecSummary(report, { reportPath: '/demo/orders/reports/2026-10-01-spec.md' }, PLAIN);

    expect(text).toMatchInlineSnapshot(`
      "spec · orders · Orders API 1.0.0 → 2.0.0

        ● critical  removed-operations  Operation \`deleteOrder\` was removed. \`delete_order\` calls it.

        1 finding · 1 critical
        → /demo/orders/reports/2026-10-01-spec.md"
    `);
  });
});

describe('renderCollectSummary', () => {
  it('renderCollectSummary_mixedResults_listsCollectedSkippedAndFailed', () => {
    const text = renderCollectSummary(aCollectSummary(), { server: 'orders' }, PLAIN);

    expect(text).toMatchInlineSnapshot(`
      "collect · orders

        ✓ spec-source    1 observation
        ✓ sandbox-probe  3 observations
        – sandbox-probe  skipped GET /orders/{orderId}: no example
        ✗ gateway-logs   access.jsonl line 3 is not JSON

        4 observations · 1 skipped · 1 failed"
    `);
  });

  it('renderCollectSummary_colourOn_addsOnlyColourToThePlainText', () => {
    const coloured = renderCollectSummary(aCollectSummary(), { server: 'orders' }, { colour: true, width: 100 });

    expect(coloured).toContain(`${CYAN}collect`);
    expect(stripVTControlCharacters(coloured)).toBe(renderCollectSummary(aCollectSummary(), { server: 'orders' }, PLAIN));
  });

  it('renderCollectSummary_nothingCollected_saysSo', () => {
    const empty: RunCollectorsSummary = { collected: { 'spec-source': 0, 'sandbox-probe': 0, 'production-probe': 0, 'gateway-logs': 0 }, skipped: [], failed: [] };

    expect(renderCollectSummary(empty, { server: 'orders' }, PLAIN)).toBe('collect · orders\n\n  0 observations');
  });
});

describe('colourEnabled', () => {
  it.each([
    { isTty: true, env: {}, expected: true },
    { isTty: true, env: { NO_COLOR: '1' }, expected: false },
    { isTty: true, env: { NO_COLOR: '' }, expected: true },
    { isTty: false, env: {}, expected: false },
  ])('colourEnabled_tty$isTty_env$env_returns$expected', ({ isTty, env, expected }) => {
    expect(colourEnabled(isTty, env)).toBe(expected);
  });
});

describe('terminalColumns', () => {
  it.each([
    { isTty: true, columns: 120, expected: 120 },
    { isTty: true, columns: 0, expected: 80 },
    { isTty: true, columns: undefined, expected: 80 },
    { isTty: false, columns: 120, expected: 80 },
  ])('terminalColumns_tty$isTty_columns$columns_returns$expected', ({ isTty, columns, expected }) => {
    expect(terminalColumns(isTty, columns)).toBe(expected);
  });
});
