export type Command = (args: readonly string[]) => Promise<number>;

export type CliDeps = {
  readonly commands: Readonly<Record<string, Command>>;
  readonly stderr: (line: string) => void;
};

export async function runCli([name, ...args]: readonly string[], { commands, stderr }: CliDeps): Promise<number> {
  const command = name === undefined ? undefined : commands[name];
  if (command === undefined) {
    stderr(`Usage: self-maintaining-mcp <command> [options]\nCommands: ${Object.keys(commands).join(', ')}`);
    return 2;
  }
  return command(args);
}
