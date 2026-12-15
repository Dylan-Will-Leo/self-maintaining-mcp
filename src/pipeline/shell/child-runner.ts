import type { spawn as spawnProcess } from 'node:child_process';
import { type CommandResult, INTERRUPTED_EXIT } from './shell.js';

export type ChildRunnerDeps = {
  readonly spawn: typeof spawnProcess;
  readonly command: readonly [string, ...string[]];  // this binary: node, its flags and the script
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly setRawMode?: (on: boolean) => void;  // the shell's stdin, when it is a terminal
  readonly signals: { readonly on: (signal: 'SIGINT', listener: () => void) => void; readonly off: (signal: 'SIGINT', listener: () => void) => void };
};

const ignore = (): void => undefined;

/**
 * Runs a command line as a child of this binary. Its stderr is the terminal, so its summary shows as it would
 * outside the shell; its stdout comes back. With raw mode off, Ctrl-C reaches the child from the terminal and
 * stops it, while the shell ignores the signal and stays open.
 */
export function createChildRunner(deps: ChildRunnerDeps): (argv: readonly string[]) => Promise<CommandResult> {
  const [file, ...args] = deps.command;
  return async (argv) => {
    deps.setRawMode?.(false);
    deps.signals.on('SIGINT', ignore);
    try {
      return await new Promise<CommandResult>((resolve, reject) => {
        const child = deps.spawn(file, [...args, ...argv], { stdio: ['ignore', 'pipe', 'inherit'], env: deps.env });
        let stdout = '';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk: string) => (stdout += chunk));
        child.on('error', reject);
        child.on('close', (code, signal) => {
          const lines = stdout.split(/\r?\n/).filter((line) => line !== '');
          resolve({ exitCode: code ?? (signal === 'SIGINT' ? INTERRUPTED_EXIT : 1), stdout: lines });
        });
      });
    } finally {
      deps.signals.off('SIGINT', ignore);
      deps.setRawMode?.(true);
    }
  };
}
