import { COLLECTOR_NAMES, type RunCollectorsSummary } from '../../api/index.js';
import { cutToWidth, paletteFor, plural, renderHeader, type TerminalOptions } from './terminal.js';

const INDENT = '  ';

type Row = { readonly mark: string; readonly collector: string; readonly text: string };

function rows(summary: RunCollectorsSummary, palette: ReturnType<typeof paletteFor>): Row[] {
  const collected = COLLECTOR_NAMES.flatMap((collector) => {
    const count = summary.collected[collector];
    return count === 0 ? [] : [{ mark: palette.green('✓'), collector, text: plural(count, 'observation') }];
  });
  const skipped = summary.skipped.map(({ collector, subject, reason }) => ({ mark: palette.yellow('–'), collector, text: `skipped ${subject}: ${reason}` }));
  const failed = summary.failed.map(({ collector, reason }) => ({ mark: palette.red('✗'), collector, text: reason }));
  return [...collected, ...skipped, ...failed];
}

export function renderCollectSummary(summary: RunCollectorsSummary, context: { readonly server: string }, options: TerminalOptions): string {
  const palette = paletteFor(options);
  const lines = rows(summary, palette);
  const collectorWidth = Math.max(0, ...lines.map((row) => row.collector.length));
  const body = lines.map(({ mark, collector, text }) => {
    const used = INDENT.length + 2 + collectorWidth + 2;
    return `${INDENT}${mark} ${palette.dim(collector.padEnd(collectorWidth))}  ${cutToWidth(text, used, options.width)}`;
  });
  const observations = Object.values(summary.collected).reduce((sum, count) => sum + count, 0);
  const totals = [
    observations === 0 ? plural(observations, 'observation') : palette.green(plural(observations, 'observation')),
    ...(summary.skipped.length === 0 ? [] : [palette.yellow(`${summary.skipped.length} skipped`)]),
    ...(summary.failed.length === 0 ? [] : [palette.red(`${summary.failed.length} failed`)]),
  ].join(palette.dim(' · '));
  return [renderHeader({ command: 'collect', parts: [context.server] }, palette), '', ...(body.length === 0 ? [] : [...body, '']), `${INDENT}${totals}`].join('\n');
}
