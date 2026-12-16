import { readdir, readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { fixturePath } from '../../../../test/fixtures.js';
import { SpecReportSchema } from '../../../api/index.js';
import { AdaptReportSchema } from '../../../mcp/index.js';
import { MAX_FINDINGS_SHOWN, renderFindingsSummary } from '../../ui/findings-summary.js';
import { adaptSummary } from '../../ui/adapt-summary.js';
import { specSummary } from '../../ui/spec-summary.js';
import type { ReportFile } from '../server-folders.js';
import { renderReportPage } from './report-page.js';

const DIR = '/servers/orders';
const WIDE = { colour: false, width: 10_000 };

const textOf = (markup: string): string =>
  markup
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');

const reportFixtures = (await readdir(fixturePath('reports'))).filter((name) => name.endsWith('.json')).toSorted();

async function reportFile(name: string): Promise<ReportFile> {
  const json = JSON.parse(await readFile(fixturePath(`reports/${name}`), 'utf8')) as unknown;
  return name.startsWith('api-')
    ? { file: '2026-10-01-spec.json', kind: 'spec', report: SpecReportSchema.parse(json) }
    : { file: '2026-10-01-adapt.json', kind: 'adapt', report: AdaptReportSchema.parse(json) };
}

describe('the terminal summary and the report page', () => {
  it.each(reportFixtures)('%s_showTheSameFindingsInTheSameOrderWithTheSameTotalsAndCost', async (name) => {
    const file = await reportFile(name);
    if ('error' in file) throw new Error(file.error);
    const reportPath = `${DIR}/reports/${file.file}`;
    const summary = file.kind === 'spec' ? specSummary(file.report, { reportPath }) : adaptSummary(file.report, { command: 'adapt', rulesOnly: (file.report.cost?.calls ?? 0) === 0, reportPath });
    const terminal = renderFindingsSummary(summary, WIDE).split('\n');
    const page = renderReportPage({ name: 'orders', dir: DIR, reports: [], runs: [], deadLetters: [] }, file);

    const terminalTitles = terminal.filter((line) => line.startsWith('  ● ')).map((line) => line.split(/ {2,}/).slice(3).join('  '));
    const pageTitles = [...page.matchAll(/<h3>(.*?)<\/h3>/g)].map(([, title = '']) => textOf(title));
    const terminalTotals = terminal.at(-2)?.trim();
    const pageTotals = textOf(/<p class="totals">(.*?)<\/p>/.exec(page)?.[1] ?? '').trim();

    expect(pageTitles).toHaveLength(summary.findings.length);
    expect(pageTitles.slice(0, MAX_FINDINGS_SHOWN)).toEqual(terminalTitles);
    expect(pageTotals).toBe(terminalTotals);
    expect(textOf(/<h1>(.*?)<\/h1>/.exec(page)?.[1] ?? '')).toBe(terminal[0]);
  });
});
