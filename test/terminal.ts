import type { TerminalDeps } from '../src/pipeline/index.js';

export type TerminalSettings = Omit<TerminalDeps, 'stderr'>;

// Neither stream is a terminal, as in CI: stdout gets the JSON line and nothing else is printed.
export const NO_TERMINAL: TerminalSettings = { isTty: false, stdoutIsTty: false, columns: 80, stdoutColumns: 80, colour: false };

// stdout is a pipe or a file and stderr a terminal, as in `adapt > out.json`: JSON on stdout, the summary on stderr.
// No colour, so tests compare plain text.
export const A_TERMINAL: TerminalSettings = { isTty: true, stdoutIsTty: false, columns: 100, stdoutColumns: 80, colour: false };

// A person at a terminal: the summary on stdout instead of the JSON line.
export const INTERACTIVE: TerminalSettings = { isTty: true, stdoutIsTty: true, columns: 100, stdoutColumns: 90, colour: false };
