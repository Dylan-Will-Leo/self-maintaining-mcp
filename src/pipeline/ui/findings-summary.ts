import type { Urgency } from '../../shared/index.js';
import { cutToWidth, type Palette, paletteFor, plural, type TerminalOptions } from './terminal.js';

export const MAX_FINDINGS_SHOWN = 10;

const URGENCIES: readonly Urgency[] = ['critical', 'high', 'medium', 'low'];
const URGENCY_WIDTH = Math.max(...URGENCIES.map((urgency) => urgency.length));
const INDENT = '  ';

type SummaryFinding = { readonly analyser: string; readonly urgency: Urgency; readonly title: string };
type SummaryDeadLetter = { readonly analyser: string; readonly method: string; readonly id: string; readonly reason: string };

// What the adapt and spec summaries share: findings by urgency, dead letters, totals and the report path.
export type FindingsSummary = {
  readonly header: string;
  readonly findings: readonly SummaryFinding[];
  readonly deadLetters: readonly SummaryDeadLetter[];
  readonly skipped: number;
  readonly cost?: string;  // already formatted, such as $0.0061
  readonly reportPath: string;
};

const urgencyColour = (palette: Palette, urgency: Urgency): ((text: string) => string) =>
  ({ critical: (text: string) => palette.bold(palette.red(text)), high: palette.red, medium: palette.yellow, low: palette.blue })[urgency];

const byUrgency = (findings: readonly SummaryFinding[]): SummaryFinding[] =>
  URGENCIES.flatMap((urgency) => findings.filter((finding) => finding.urgency === urgency));

function findingLines(findings: readonly SummaryFinding[], options: TerminalOptions, palette: Palette): string[] {
  const shown = byUrgency(findings).slice(0, MAX_FINDINGS_SHOWN);
  const analyserWidth = Math.max(0, ...shown.map((finding) => finding.analyser.length));
  const lines = shown.map(({ analyser, urgency, title }) => {
    const prefix = `${INDENT}● ${urgency.padEnd(URGENCY_WIDTH)}  ${analyser.padEnd(analyserWidth)}  `;
    const colour = urgencyColour(palette, urgency);
    return `${INDENT}${colour(`● ${urgency.padEnd(URGENCY_WIDTH)}`)}  ${palette.dim(analyser.padEnd(analyserWidth))}  ${cutToWidth(title, prefix.length, options.width)}`;
  });
  const hidden = findings.length - shown.length;
  return hidden > 0 ? [...lines, `${INDENT}…and ${hidden} more`] : lines;
}

function deadLetterLines(deadLetters: readonly SummaryDeadLetter[], options: TerminalOptions, palette: Palette): string[] {
  return deadLetters.map(({ analyser, method, id, reason }) => {
    const label = '✗ dead letter';
    const text = cutToWidth(`${analyser} · ${method} · ${id}: ${reason}`, INDENT.length + label.length + 2, options.width);
    return `${INDENT}${palette.red(label)}  ${text}`;
  });
}

function totalsLine(summary: FindingsSummary, palette: Palette): string {
  const counts = URGENCIES.flatMap((urgency) => {
    const count = summary.findings.filter((finding) => finding.urgency === urgency).length;
    return count === 0 ? [] : [urgencyColour(palette, urgency)(`${count} ${urgency}`)];
  });
  const total = summary.findings.length === 0 ? 'no findings' : plural(summary.findings.length, 'finding');
  const deadLetters = summary.deadLetters.length === 0 ? [] : [palette.red(plural(summary.deadLetters.length, 'dead letter'))];
  const cost = summary.cost === undefined ? [] : [summary.cost];
  const skipped = summary.skipped === 0 ? '' : palette.dim(`   (${plural(summary.skipped, 'analyser')} skipped)`);
  return `${INDENT}${[total, ...counts, ...deadLetters, ...cost].join(' · ')}${skipped}`;
}

export function renderFindingsSummary(summary: FindingsSummary, options: TerminalOptions): string {
  const palette = paletteFor(options);
  const body = [...findingLines(summary.findings, options, palette), ...deadLetterLines(summary.deadLetters, options, palette)];
  return [
    palette.bold(summary.header),
    '',
    ...(body.length === 0 ? [] : [...body, '']),
    totalsLine(summary, palette),
    `${INDENT}${palette.dim(`→ ${summary.reportPath}`)}`,
  ].join('\n');
}
