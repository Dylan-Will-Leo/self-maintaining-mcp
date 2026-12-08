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
  readonly isTty: boolean;  // stderr is a terminal: only then is a summary printed
  readonly columns: number;
  readonly colour: boolean;
  readonly stderr: (line: string) => void;
};

// Scripts and CI read stdout's JSON, so the summary goes to stderr and only in a terminal.
export function printSummary(deps: TerminalDeps, render: (options: TerminalOptions) => string): void {
  if (deps.isTty) deps.stderr(render({ colour: deps.colour, width: deps.columns }));
}
