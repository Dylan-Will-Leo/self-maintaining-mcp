import { COLLECTOR_NAMES, type RunCollectorsSummary } from '../../api/index.js';
import { cutToWidth, type Header, paletteFor, plural, renderHeader, type TerminalOptions } from './terminal.js';

const INDENT = '  ';

export type CollectRow = { readonly kind: 'collected' | 'skipped' | 'failed'; readonly collector: string; readonly text: string };

export type CollectSummaryView = {
  readonly header: Header;
  readonly rows: readonly CollectRow[];
  readonly observations: number;
  readonly skipped: number;
  readonly failed: number;
};

export function collectSummary(summary: RunCollectorsSummary, context: { readonly server: string }): CollectSummaryView {
  const collected = COLLECTOR_NAMES.flatMap((collector) => {
    const count = summary.collected[collector];
    return count === 0 ? [] : [{ kind: 'collected' as const, collector, text: plural(count, 'observation') }];
  });
  const skipped = summary.skipped.map(({ collector, subject, reason }) => ({ kind: 'skipped' as const, collector, text: `skipped ${subject}: ${reason}` }));
  const failed = summary.failed.map(({ collector, reason }) => ({ kind: 'failed' as const, collector, text: reason }));
  return {
    header: { command: 'collect', parts: [context.server] },
    rows: [...collected, ...skipped, ...failed],
    observations: Object.values(summary.collected).reduce((sum, count) => sum + count, 0),
    skipped: summary.skipped.length,
    failed: summary.failed.length,
  };
}

export function renderCollectSummaryView(view: CollectSummaryView, options: TerminalOptions): string {
  const palette = paletteFor(options);
  const marks = { collected: palette.green('✓'), skipped: palette.yellow('–'), failed: palette.red('✗') };
  const collectorWidth = Math.max(0, ...view.rows.map((row) => row.collector.length));
  const body = view.rows.map(({ kind, collector, text }) => {
    const used = INDENT.length + 2 + collectorWidth + 2;
    return `${INDENT}${marks[kind]} ${palette.dim(collector.padEnd(collectorWidth))}  ${cutToWidth(text, used, options.width)}`;
  });
  const totals = [
    view.observations === 0 ? plural(view.observations, 'observation') : palette.green(plural(view.observations, 'observation')),
    ...(view.skipped === 0 ? [] : [palette.yellow(`${view.skipped} skipped`)]),
    ...(view.failed === 0 ? [] : [palette.red(`${view.failed} failed`)]),
  ].join(palette.dim(' · '));
  return [renderHeader(view.header, palette), '', ...(body.length === 0 ? [] : [...body, '']), `${INDENT}${totals}`].join('\n');
}

export const renderCollectSummary = (summary: RunCollectorsSummary, context: { readonly server: string }, options: TerminalOptions): string =>
  renderCollectSummaryView(collectSummary(summary, context), options);
