export const BIN = 'self-maintaining-mcp';

const PLAIN = /^[\w@%+=:,./-]+$/;

// POSIX single quotes: everything inside is literal, and a single quote is closed, escaped and reopened.
export const quoteArgument = (argument: string): string => (PLAIN.test(argument) ? argument : `'${argument.replaceAll("'", "'\\''")}'`);

/** argv as a line a person can paste into a POSIX shell. */
export const commandLine = (argv: readonly string[]): string => [BIN, ...argv].map(quoteArgument).join(' ');
