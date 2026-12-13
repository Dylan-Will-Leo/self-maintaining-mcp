import { parseArgs } from 'node:util';
import { InvalidBindings, InvalidSpec } from '../api/index.js';
import { DetachedHead, DirtyWorkingTree, GitHubAuthFailed, GitHubNotFound, InvalidMemoryFile, InvalidReport, InvalidTraceLog, ToolListFailed } from '../code-factory/index.js';
import { InvalidAdaptInput } from '../mcp/index.js';
import { type Clock, InvalidAgentConfig } from '../shared/index.js';
import { InvalidServerFolder } from './invalid-server-folder.js';
import type { TerminalDeps } from './ui/terminal.js';

// What every command gets from src/bin.ts. Each command adds what it needs, such as fetch or env.
export type CommandDeps = TerminalDeps & {
  readonly clock: Clock;
  readonly readFile: (path: string) => Promise<string>;
  readonly writeFile: (path: string, text: string) => Promise<void>;  // creates missing parent folders
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
};

export type OptionSpec = { readonly type: 'string' | 'boolean'; readonly multiple?: boolean };
export type OptionSpecs = Readonly<Record<string, OptionSpec>>;

type ValueOf<S extends OptionSpec> = S['type'] extends 'boolean' ? boolean : S['multiple'] extends true ? readonly string[] : string;

export type CommandValues<O extends OptionSpecs, R extends keyof O> = { readonly [K in R]: ValueOf<O[K]> } & {
  readonly [K in Exclude<keyof O, R>]?: ValueOf<O[K]>;
};

// Every command takes --json: print the JSON line even in a terminal.
const JSON_OPTION = { json: { type: 'boolean' } } as const;

export type RunValues<O extends OptionSpecs, R extends keyof O & string> = CommandValues<O, R> & { readonly json: boolean };

export type CommandSpec<O extends OptionSpecs, R extends keyof O & string, D> = {
  readonly usage: string;
  readonly options: O;
  readonly required?: readonly R[];
  readonly run: (values: RunValues<O, R>, deps: D) => Promise<number>;
};

// The usage and options ride along, so the shell can list and complete a command without running it.
export type DefinedCommand<D> = ((argv: readonly string[], deps: D) => Promise<number>) & { readonly usage: string; readonly options: OptionSpecs };

// Errors a user can fix from the message alone. Anything else is a bug and keeps its stack.
const KNOWN_ERRORS = [InvalidServerFolder, InvalidSpec, InvalidBindings, InvalidReport, InvalidAdaptInput, InvalidAgentConfig, ToolListFailed,
  DirtyWorkingTree, DetachedHead, GitHubAuthFailed, GitHubNotFound, InvalidTraceLog, InvalidMemoryFile] as const;

const isKnownError = (error: unknown): error is Error => KNOWN_ERRORS.some((known) => error instanceof known);

export const EXIT = { ok: 0, failed: 1, usage: 2 } as const;

export function defineCommand<O extends OptionSpecs, R extends keyof O & string = never, D extends { readonly stderr: (line: string) => void } = never>(
  spec: CommandSpec<O, R, D>,
): DefinedCommand<D> {
  const run = async (argv: readonly string[], deps: D): Promise<number> => {
    const values = parseValues(spec, argv);
    if (values === undefined) {
      deps.stderr(spec.usage);
      return EXIT.usage;
    }
    try {
      return await spec.run(values, deps);
    } catch (error) {
      if (!isKnownError(error)) throw error;
      deps.stderr(error.message);
      return EXIT.failed;
    }
  };
  return Object.assign(run, { usage: spec.usage, options: { ...spec.options, ...JSON_OPTION } });
}

function parseValues<O extends OptionSpecs, R extends keyof O & string, D>(spec: CommandSpec<O, R, D>, argv: readonly string[]): RunValues<O, R> | undefined {
  let values: Readonly<Record<string, unknown>>;
  try {
    ({ values } = parseArgs({ args: [...argv], options: { ...spec.options, ...JSON_OPTION }, strict: true, allowPositionals: false }));
  } catch {
    return undefined;
  }
  const hasEmpty = Object.values(values).some((value) => value === '');
  const hasMissing = (spec.required ?? []).some((name) => values[name] === undefined);
  // parseArgs checks each value against its option's type, so the cast only adds which keys are required.
  return hasEmpty || hasMissing ? undefined : ({ ...values, json: values.json === true } as RunValues<O, R>);
}
