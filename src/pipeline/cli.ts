import type { CommandIo, Registry } from './registry.js';

export type CliDeps = {
  readonly commands: Registry;
  readonly io: CommandIo;
};

function usage(commands: Registry): string {
  const names = Object.keys(commands);
  const width = Math.max(0, ...names.map((name) => name.length));
  const lines = Object.values(commands).map(({ info }) => `  ${info.name.padEnd(width)}  ${info.summary}`);
  return ['Usage: self-maintaining-mcp <command> [options]', `Commands: ${names.join(', ')}`, '', ...lines].join('\n');
}

export async function runCli([name, ...args]: readonly string[], { commands, io }: CliDeps): Promise<number> {
  const command = name === undefined ? undefined : commands[name];
  if (command === undefined) {
    io.stderr(usage(commands));
    return 2;
  }
  return command.run(args, io);
}
