import { join } from 'node:path';

export const HISTORY_SIZE = 500;

export const historyPath = (home: string): string => join(home, '.self-maintaining-mcp', 'history');

/** The lines of a history file, oldest first, as readline wants them: newest first. */
export const parseHistory = (text: string): readonly string[] =>
  text
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .slice(-HISTORY_SIZE)
    .toReversed();

export const renderHistory = (newestFirst: readonly string[]): string => newestFirst.toReversed().map((line) => `${line}\n`).join('');
