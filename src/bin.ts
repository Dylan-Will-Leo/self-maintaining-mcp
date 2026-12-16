#!/usr/bin/env node
import { execFile, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { z } from 'zod';
import { createJsonlObservationSink } from './api/index.js';
import { createFixtureCheck, createGitHubClient, createProcessToolLister } from './code-factory/index.js';
import { createJsonlDeadLetterSink, createModel } from './mcp/index.js';
import { createEmbeddings, type SecretRules } from './shared/index.js';
import {
  bannerModels,
  catalogOf,
  colourEnabled,
  type CommandIo,
  createChildRunner,
  createCommands,
  createNodeListen,
  globFiles,
  infosOf,
  listDirectory,
  listFiles,
  type RegistryDeps,
  runCli,
  runShell,
  terminalColumns,
} from './pipeline/index.js';

const MEMORY_DIR = fileURLToPath(new URL('../memory', import.meta.url));
const PACKAGE_JSON = fileURLToPath(new URL('../package.json', import.meta.url));

// The streams' types say isTTY is always a boolean, but it is undefined when the stream is a pipe or a file.
const stderrIsTty = (process.stderr.isTTY as boolean | undefined) === true;
const stdoutIsTty = (process.stdout.isTTY as boolean | undefined) === true;

const io: CommandIo = {
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
};

const readText = (path: string) => readFile(path, 'utf8');

const registryDeps: RegistryDeps = {
  clock: () => new Date(),
  readFile: readText,
  writeFile: async (path, text) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text, 'utf8');
  },
  isTty: stderrIsTty,
  stdoutIsTty,
  columns: terminalColumns(stderrIsTty, process.stderr.columns),
  stdoutColumns: terminalColumns(stdoutIsTty, process.stdout.columns),
  colour: colourEnabled(stderrIsTty || stdoutIsTty, process.env),
  env: process.env,
  run: promisify(execFile),
  fetch,
  sleep: (ms: number) => sleep(ms),
  glob: globFiles,
  realpath,
  memoryDir: MEMORY_DIR,
  createToolLister: (command: readonly string[], rules: SecretRules) => createProcessToolLister({ command, rules }),
  createModel,
  createEmbeddings,
  createGitHubClient,
  createDeadLetterSink: createJsonlDeadLetterSink,
  createSink: createJsonlObservationSink,
  createFixtureCheck,
  listFiles,
  listen: createNodeListen(process),
  token: randomBytes(32).toString('hex'),
  newId: randomUUID,
};

const commands = createCommands(registryDeps);

const inTerminal = (process.stdin.isTTY as boolean | undefined) === true && stdoutIsTty;

async function shell(): Promise<number> {
  const { version } = z.object({ version: z.string() }).parse(JSON.parse(await readText(PACKAGE_JSON)));
  const [script] = process.argv.slice(1);
  if (script === undefined) throw new Error('no script path in process.argv');
  return runShell({
    input: process.stdin,
    output: process.stdout,
    terminal: true,
    colour: colourEnabled(true, process.env),
    version,
    models: bannerModels(process.env),
    columns: terminalColumns(true, process.stdout.columns),
    catalog: catalogOf(infosOf(commands)),
    runCommand: createChildRunner({
      spawn,
      command: [process.execPath, ...process.execArgv, script],
      env: process.env,
      setRawMode: (on) => process.stdin.setRawMode(on),
      signals: process,
    }),
    readFile: readText,
    writeFile: registryDeps.writeFile,
    listDir: listDirectory,
    home: homedir(),
    cwd: process.cwd(),
  });
}

const argv = process.argv.slice(2);

process.exitCode = argv.length === 0 && inTerminal ? await shell() : await runCli(argv, { commands, io });
