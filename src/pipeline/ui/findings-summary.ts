import type { Urgency } from '../../shared/index.js';
import { cutToWidth, type Header, type Palette, paletteFor, plural, renderHeader, renderReportPath, type TerminalOptions } from './terminal.js';

export const MAX_FINDINGS_SHOWN = 10;

const URGENCIES: readonly Urgency[] = ['critical', 'high', 'medium', 'low'];
const URGENCY_WIDTH = Math.max(...URGENCIES.map((urgency) => urgency.length));
const INDENT = '  ';

export type SummaryFinding = { readonly analyser: string; readonly urgency: Urgency; readonly title: string };
export type SummaryDeadLetter = { readonly analyser: string; readonly method: string; readonly id: string; readonly reason: string };
export type UrgencyCount = { readonly urgency: Urgency; readonly count: number };

// What the adapt and spec summaries share, decided once for the terminal and the web UI: findings most urgent first,
// counts by urgency, dead letters, cost and the report path. Renderers only choose the look, and how many findings fit.
export type FindingsSummary<F extends SummaryFinding = SummaryFinding> = {
  readonly header: Header;
  readonly findings: readonly F[];  // most urgent first
  readonly counts: readonly UrgencyCount[];  // urgencies with findings, most urgent first
  readonly deadLetters: readonly SummaryDeadLetter[];
  readonly skipped: number;
  readonly cost?: string;  // already formatted, such as $0.0061
  readonly reportPath: string;
};

export type FindingsSummaryInput<F extends SummaryFinding> = Omit<FindingsSummary<F>, 'counts'>;

export function findingsSummary<F extends SummaryFinding>(input: FindingsSummaryInput<F>): FindingsSummary<F> {
  const findings = URGENCIES.flatMap((urgency) => input.findings.filter((finding) => finding.urgency === urgency));
  const counts = URGENCIES.flatMap((urgency) => {
    const count = findings.filter((finding) => finding.urgency === urgency).length;
    return count === 0 ? [] : [{ urgency, count }];
  });
  return { ...input, findings, counts };
}

const urgencyColour = (palette: Palette, urgency: Urgency): ((text: string) => string) =>
  ({ critical: (text: string) => palette.bold(palette.red(text)), high: palette.red, medium: palette.yellow, low: palette.blue })[urgency];

function findingLines(findings: readonly SummaryFinding[], options: TerminalOptions, palette: Palette): string[] {
  const shown = findings.slice(0, MAX_FINDINGS_SHOWN);
  const analyserWidth = Math.max(0, ...shown.map((finding) => finding.analyser.length));
  const lines = shown.map(({ analyser, urgency, title }) => {
    const prefix = `${INDENT}● ${urgency.padEnd(URGENCY_WIDTH)}  ${analyser.padEnd(analyserWidth)}  `;
    const colour = urgencyColour(palette, urgency);
    return `${INDENT}${colour(`● ${urgency.padEnd(URGENCY_WIDTH)}`)}  ${palette.dim(analyser.padEnd(analyserWidth))}  ${cutToWidth(title, prefix.length, options.width)}`;
  });
  const hidden = findings.length - shown.length;
  return hidden > 0 ? [...lines, `${INDENT}${palette.dim(`…and ${hidden} more`)}`] : lines;
}

function deadLetterLines(deadLetters: readonly SummaryDeadLetter[], options: TerminalOptions, palette: Palette): string[] {
  return deadLetters.map(({ analyser, method, id, reason }) => {
    const label = '✗ dead letter';
    const text = cutToWidth(`${analyser} · ${method} · ${id}: ${reason}`, INDENT.length + label.length + 2, options.width);
    return `${INDENT}${palette.red(label)}  ${text}`;
  });
}

function totalsLine(summary: FindingsSummary, palette: Palette): string {
  const counts = summary.counts.map(({ urgency, count }) => urgencyColour(palette, urgency)(`${count} ${urgency}`));
  const total = summary.findings.length === 0 ? palette.green('✓ no findings') : palette.bold(plural(summary.findings.length, 'finding'));
  const deadLetters = summary.deadLetters.length === 0 ? [] : [palette.red(plural(summary.deadLetters.length, 'dead letter'))];
  const cost = summary.cost === undefined ? [] : [palette.magenta(summary.cost)];
  const skipped = summary.skipped === 0 ? '' : palette.dim(`   (${plural(summary.skipped, 'analyser')} skipped)`);
  return `${INDENT}${[total, ...counts, ...deadLetters, ...cost].join(palette.dim(' · '))}${skipped}`;
}

export function renderFindingsSummary(summary: FindingsSummary, options: TerminalOptions): string {
  const palette = paletteFor(options);
  const body = [...findingLines(summary.findings, options, palette), ...deadLetterLines(summary.deadLetters, options, palette)];
  return [
    renderHeader(summary.header, palette),
    '',
    ...(body.length === 0 ? [] : [...body, '']),
    totalsLine(summary, palette),
    `${INDENT}${renderReportPath(summary.reportPath, palette)}`,
  ].join('\n');
}
