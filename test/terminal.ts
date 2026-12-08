import type { TerminalDeps } from '../src/pipeline/index.js';

type TerminalSettings = Omit<TerminalDeps, 'stderr'>;

// stderr isn't a terminal, as in CI: commands print no summary.
export const NO_TERMINAL: TerminalSettings = { isTty: false, columns: 80, colour: false };

// A terminal without colour, so tests compare plain text.
export const A_TERMINAL: TerminalSettings = { isTty: true, columns: 100, colour: false };
