import { stripVTControlCharacters } from 'node:util';
import type { FactoryEnd, FactoryProgress, Mark, WorkItemProgress, WorkItemStatus } from './factory-progress.js';
import { cutToWidth, type Palette, paletteFor, plural, renderHeader, renderReportPath, type TerminalOptions } from './terminal.js';

const INDENT = '  ';
const GAP = '  ';
const REASON_PREFIX = '    ↳ ';
export const SHORT_SHA = 7;

export const SYMBOLS: Readonly<Record<Mark, string>> = { passed: '✓', failed: '✗', 'needs-person': '?', running: '◌' };

function renderMark(mark: Mark, palette: Palette): string {
  const colour = { passed: palette.green, failed: palette.red, 'needs-person': palette.yellow, running: palette.cyan }[mark];
  return colour(SYMBOLS[mark]);
}

function renderSteps({ steps }: WorkItemProgress, palette: Palette): string {
  const step = (name: string, marks: readonly Mark[]) => (marks.length === 0 ? [] : [`${name} ${marks.map((mark) => renderMark(mark, palette)).join(palette.dim(' → '))}`]);
  const one = (mark: Mark | undefined) => (mark === undefined ? [] : [mark]);
  return [...step('tester', one(steps.tester)), ...step('specialist', one(steps.specialist)), ...step('checks', one(steps.checks)), ...step('review', steps.review)].join(GAP);
}

export const STATUS_TEXT: Readonly<Record<WorkItemStatus, string>> = {
  waiting: 'waiting',
  running: 'running',
  committed: 'committed',
  'needs-person': 'for a person',
  failed: 'failed',
  'not-attempted': 'not attempted',
};

function renderStatus(item: WorkItemProgress, palette: Palette): string {
  const text = item.commit === undefined || item.status !== 'committed' ? STATUS_TEXT[item.status] : `${STATUS_TEXT.committed} ${item.commit.slice(0, SHORT_SHA)}`;
  const colour = { waiting: palette.dim, running: palette.cyan, committed: palette.green, 'needs-person': palette.yellow, failed: palette.red, 'not-attempted': palette.yellow }[item.status];
  return colour(text);
}

const visibleLength = (text: string): number => stripVTControlCharacters(text).length;

const padVisible = (text: string, width: number): string => `${text}${' '.repeat(Math.max(0, width - visibleLength(text)))}`;

function renderWorkItems(items: readonly WorkItemProgress[], options: TerminalOptions, palette: Palette): string[] {
  const rows = items.map((item) => ({ item, steps: renderSteps(item, palette) }));
  const widest = (cell: (row: (typeof rows)[number]) => string) => Math.max(0, ...rows.map((row) => visibleLength(cell(row))));
  const [targetWidth, specialistWidth, stepsWidth] = [widest(({ item }) => item.target), widest(({ item }) => item.specialist), widest(({ steps }) => steps)];
  return rows.flatMap(({ item, steps }) => {
    const cells = [padVisible(palette.bold(item.target), targetWidth), padVisible(palette.dim(item.specialist), specialistWidth), ...(steps === '' ? [] : [padVisible(steps, stepsWidth)])];
    const line = `${INDENT}${[...cells, renderStatus(item, palette)].join(GAP)}`;
    const reason = item.reason === undefined ? [] : [`${REASON_PREFIX}${palette.yellow(cutToWidth(item.reason, REASON_PREFIX.length, options.width))}`];
    return [line, ...reason];
  });
}

export const count = (items: readonly WorkItemProgress[], status: WorkItemStatus): number => items.filter((item) => item.status === status).length;

function renderEnd(items: readonly WorkItemProgress[], end: FactoryEnd, palette: Palette): string[] {
  const [failed, notAttempted] = [count(items, 'failed'), count(items, 'not-attempted')];
  const totals = [
    `${count(items, 'committed')} committed`,
    `${count(items, 'needs-person')} for a person`,
    ...(failed === 0 ? [] : [palette.red(`${failed} failed`)]),
    ...(notAttempted === 0 ? [] : [`${notAttempted} not attempted`]),
    `$${end.costUsd.toFixed(3)}`,
    `${Math.round(end.elapsedMs / 1000)} s`,
  ];
  // A dry run's pull request is `dry-run:<branch>`, not a link.
  const where = end.pullRequest !== undefined && /^https?:\/\//.test(end.pullRequest) ? end.pullRequest : end.branch;
  return ['', `${INDENT}${totals.join(palette.dim(' · '))}`, `${INDENT}${renderReportPath(where, palette)}`];
}

/** One line per work item, updated as its agents finish their steps, then the totals once the run returns. */
export function renderFactoryProgress(progress: FactoryProgress, options: TerminalOptions): string {
  const palette = paletteFor(options);
  const header = renderHeader({ command: 'factory', parts: [progress.server, plural(progress.workItems.length, 'work item')], ...(progress.dryRun ? { note: 'dry run' } : {}) }, palette);
  const end = progress.end === undefined ? [] : renderEnd(progress.workItems, progress.end, palette);
  return [header, '', ...renderWorkItems(progress.workItems, options, palette), ...end].join('\n');
}
