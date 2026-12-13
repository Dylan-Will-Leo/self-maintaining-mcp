import picocolors from 'picocolors';

export type TerminalOptions = { readonly colour: boolean; readonly width: number };

export type Palette = ReturnType<typeof picocolors.createColors>;

const DEFAULT_COLUMNS = 80;

// A terminal that doesn't report its size, such as a pty from `script`, says 0 columns.
export const terminalColumns = (isTty: boolean, columns: number | undefined): number =>
  isTty && columns !== undefined && columns > 0 ? columns : DEFAULT_COLUMNS;

// https://no-color.org: any non-empty NO_COLOR turns colour off.
export const colourEnabled = (isTty: boolean, env: Readonly<Record<string, string | undefined>>): boolean =>
  isTty && (env.NO_COLOR === undefined || env.NO_COLOR === '');

export const paletteFor = (options: TerminalOptions): Palette => picocolors.createColors(options.colour);

// Cuts the text so the line, after a prefix of `used` visible characters, fits the width.
export function cutToWidth(text: string, used: number, width: number): string {
  const room = width - used;
  if (text.length <= room) return text;
  return room <= 1 ? '…' : `${text.slice(0, room - 1)}…`;
}

export type Header = { readonly command: string; readonly parts: readonly string[]; readonly note?: string };

export function renderHeader({ command, parts, note }: Header, palette: Palette): string {
  const separator = palette.dim(' · ');
  return [palette.bold(palette.cyan(command)), ...parts.map((part) => palette.bold(part)), ...(note === undefined ? [] : [palette.yellow(note)])].join(separator);
}

export const renderReportPath = (path: string, palette: Palette): string => `${palette.cyan('→')} ${palette.dim(path)}`;

export const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;

// What a command needs to print a summary for a person.
export type TerminalDeps = {
  readonly isTty: boolean;  // stderr is a terminal
  readonly stdoutIsTty: boolean;
  readonly columns: number;  // stderr's
  readonly stdoutColumns: number;
  readonly colour: boolean;  // NO_COLOR is unset. A summary only ever goes to a terminal
  readonly stderr: (line: string) => void;
};

export type OutputDeps = TerminalDeps & { readonly stdout: (line: string) => void };

export type SummaryOutput = { readonly write: (text: string) => void; readonly options: TerminalOptions };

// A person at a terminal gets the summary on stdout. A script gets the JSON line there, or asks for it with --json,
// and the summary goes to stderr only when stderr is a terminal and stdout isn't.
export const printsJson = (deps: TerminalDeps, json: boolean): boolean => json || !deps.stdoutIsTty;

/** Where a command's summary goes, if anywhere. */
export function summaryOutput(deps: OutputDeps, json: boolean): SummaryOutput | undefined {
  if (deps.stdoutIsTty) return json ? undefined : { write: deps.stdout, options: { colour: deps.colour, width: deps.stdoutColumns } };
  return deps.isTty ? { write: deps.stderr, options: { colour: deps.colour, width: deps.columns } } : undefined;
}

export type Result = { readonly jsonLine: string; readonly render: (options: TerminalOptions) => string };

/** Prints a command's result: the JSON line, the summary, or both on different streams. */
export function printResult(deps: OutputDeps, json: boolean, { jsonLine, render }: Result): void {
  if (printsJson(deps, json)) deps.stdout(jsonLine);
  const output = summaryOutput(deps, json);
  output?.write(render(output.options));
}
