import type { CommandDescription } from './command.js';
import { adapt, type AdaptDeps } from './commands/adapt.js';
import { collect, type CollectDeps } from './commands/collect.js';
import { collectSpec, type CollectSpecDeps } from './commands/collect-spec.js';
import { factory, type FactoryDeps } from './commands/factory.js';
import { learn, type LearnDeps } from './commands/learn.js';
import { prOutcome, type PrOutcomeDeps } from './commands/pr-outcome.js';
import { replay } from './commands/replay.js';
import { revise, type ReviseDeps } from './commands/revise.js';
import { scorecard, type ScorecardDeps } from './commands/scorecard.js';
import { spec, type SpecDeps } from './commands/spec.js';
import { ui, type UiDeps } from './commands/ui.js';
import type { FactoryProgress } from './ui/factory-progress.js';
import type { TerminalDeps } from './ui/terminal.js';

export type TerminalSettings = Omit<TerminalDeps, 'stderr'>;

// Where one run of a command writes. A job in the web UI passes its own, with no terminal.
export type CommandIo = {
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
  readonly terminal?: TerminalSettings;  // the registry's own when absent
  readonly progress?: (state: FactoryProgress) => void;  // factory's progress, for a web UI job
};

export type CommandInfo = Omit<CommandDescription, 'parses'> & { readonly name: string };

export type RegisteredCommand = {
  readonly info: CommandInfo;
  readonly parses: (argv: readonly string[]) => boolean;
  readonly run: (argv: readonly string[], io: CommandIo) => Promise<number>;
};

export type Registry = Readonly<Record<string, RegisteredCommand>>;

// Everything src/bin.ts builds for the commands, apart from where they write.
export type RegistryDeps = Omit<CollectSpecDeps & CollectDeps & AdaptDeps & SpecDeps & FactoryDeps & ReviseDeps & ScorecardDeps & PrOutcomeDeps & LearnDeps & UiDeps, 'stdout' | 'stderr' | 'commands' | 'progress'>;

const infoOf = (name: string, { summary, usage, options, required, confirm, cliOnly }: CommandDescription): CommandInfo => ({
  name,
  summary,
  usage,
  options,
  required,
  ...(confirm === undefined ? {} : { confirm }),
  ...(cliOnly === undefined ? {} : { cliOnly }),
});

export function createCommands(deps: RegistryDeps): Registry {
  const withIo = ({ stdout, stderr, terminal, progress }: CommandIo) => ({ ...deps, ...terminal, stdout, stderr, ...(progress === undefined ? {} : { progress }) });
  const entry = (name: string, command: CommandDescription, run: RegisteredCommand['run']): readonly [string, RegisteredCommand] => [name, { info: infoOf(name, command), parses: command.parses, run }];
  const commands: Registry = Object.fromEntries([
    entry('collect-spec', collectSpec, (argv, io) => collectSpec(argv, withIo(io))),
    entry('collect', collect, (argv, io) => collect(argv, withIo(io))),
    entry('adapt', adapt, (argv, io) => adapt(argv, withIo(io))),
    entry('replay', replay, (argv, io) => replay(argv, withIo(io))),
    entry('spec', spec, (argv, io) => spec(argv, withIo(io))),
    entry('factory', factory, (argv, io) => factory(argv, withIo(io))),
    entry('revise', revise, (argv, io) => revise(argv, withIo(io))),
    entry('scorecard', scorecard, (argv, io) => scorecard(argv, withIo(io))),
    entry('pr-outcome', prOutcome, (argv, io) => prOutcome(argv, withIo(io))),
    entry('learn', learn, (argv, io) => learn(argv, withIo(io))),
    entry('ui', ui, (argv, io) => ui(argv, { ...withIo(io), commands })),
  ]);
  return commands;
}

export const infosOf = (commands: Registry): Readonly<Record<string, CommandInfo>> => Object.fromEntries(Object.entries(commands).map(([name, { info }]) => [name, info]));
