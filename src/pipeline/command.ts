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

// A command that pushes or opens a pull request: the web UI asks the user to confirm first, unless the named flag is set.
export type Confirm = 'always' | { readonly unless: string };

export type CommandSpec<O extends OptionSpecs, R extends keyof O & string, D> = {
  readonly summary: string;  // one line, for the CLI's usage, the shell's /help and the web UI
  readonly usage: string;
  readonly options: O;
  readonly required?: readonly R[];
  readonly confirm?: Confirm;
  readonly cliOnly?: true;  // never run from the web UI, such as collect-spec, which runs in the company's CI
  readonly run: (values: RunValues<O, R>, deps: D) => Promise<number>;
};

// What a command says about itself, so the shell and the web UI can list, complete and draw it without running it.
export type CommandDescription = {
  readonly summary: string;
  readonly usage: string;
  readonly options: OptionSpecs;
  readonly required: readonly string[];
  readonly confirm?: Confirm;
  readonly cliOnly?: true;
  readonly parses: (argv: readonly string[]) => boolean;  // the flags pass the parser that run uses
};

export type DefinedCommand<D> = ((argv: readonly string[], deps: D) => Promise<number>) & CommandDescription;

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
  return Object.assign(run, {
    summary: spec.summary,
    usage: spec.usage,
    options: { ...spec.options, ...JSON_OPTION },
    required: spec.required ?? [],
    ...(spec.confirm === undefined ? {} : { confirm: spec.confirm }),
    ...(spec.cliOnly === undefined ? {} : { cliOnly: spec.cliOnly }),
    parses: (argv: readonly string[]) => parseValues(spec, argv) !== undefined,
  });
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
