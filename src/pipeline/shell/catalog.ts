import type { OptionSpecs } from '../command.js';

export type CommandInfo = { readonly usage: string; readonly options: OptionSpecs };

export type CommandCatalog = Readonly<Record<string, CommandInfo>>;

export const catalogOf = (commands: Readonly<Record<string, CommandInfo>>): CommandCatalog =>
  Object.fromEntries(Object.entries(commands).map(([name, { usage, options }]) => [name, { usage, options }]));

// These print a summary for a person, so the shell hides their JSON line. The rest print only JSON, which the shell shows.
export const SUMMARY_COMMANDS: readonly string[] = ['collect', 'spec', 'adapt', 'replay', 'factory'];

export const SLASH_COMMANDS = [
  { name: '/server', args: '<dir>', help: 'set the server folder every command runs on' },
  { name: '/help', args: '', help: 'list the commands and their flags' },
  { name: '/reports', args: '', help: "list the server folder's reports, newest first" },
  { name: '/exit', args: '', help: 'leave the shell (or Ctrl-D)' },
] as const;
