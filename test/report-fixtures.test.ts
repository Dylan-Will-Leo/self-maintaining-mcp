import { describe, expect, it } from 'vitest';
import { loadReportFixture, REPORT_FIXTURES, runAdaptOnReportFixture } from './fixtures.js';

describe('report fixtures', () => {
  it.each(REPORT_FIXTURES)('loadReportFixture_%s_equalsFreshRunAdapt', async (name) => {
    expect(await loadReportFixture(name)).toEqual(await runAdaptOnReportFixture(name));
  });

  it('loadReportFixture_looseSchema_holdsToolSchemaAndRugPullFindings', async () => {
    const report = await loadReportFixture('loose-schema');

    expect(report.findings.map((f) => [f.analyser, f.target.name])).toEqual([
      ['rug-pull', 'list_orders'],
      ['tool-schema', 'list_orders'],
    ]);
  });
});
