#!/usr/bin/env node
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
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
  adapt,
  bannerModels,
  catalogOf,
  collect,
  collectSpec,
  colourEnabled,
  type CommandDeps,
  createChildRunner,
  createNodeListen,
  factory,
  globFiles,
  learn,
  listDirectory,
  listFiles,
  prOutcome,
  replay,
  revise,
  runCli,
  runShell,
  scorecard,
  spec,
  terminalColumns,
  ui,
} from './pipeline/index.js';

const MEMORY_DIR = fileURLToPath(new URL('../memory', import.meta.url));
const PACKAGE_JSON = fileURLToPath(new URL('../package.json', import.meta.url));

const createToolLister = (command: readonly string[], rules: SecretRules) => createProcessToolLister({ command, rules });

// The streams' types say isTTY is always a boolean, but it is undefined when the stream is a pipe or a file.
const stderrIsTty = (process.stderr.isTTY as boolean | undefined) === true;
const stdoutIsTty = (process.stdout.isTTY as boolean | undefined) === true;

const deps: CommandDeps = {
  clock: () => new Date(),
  readFile: (path) => readFile(path, 'utf8'),
  writeFile: async (path, text) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text, 'utf8');
  },
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
  isTty: stderrIsTty,
  stdoutIsTty,
  columns: terminalColumns(stderrIsTty, process.stderr.columns),
  stdoutColumns: terminalColumns(stdoutIsTty, process.stdout.columns),
  colour: colourEnabled(stderrIsTty || stdoutIsTty, process.env),
};

// What the code factory commands share: the environment, processes, network, and the model and GitHub factories.
const agentDeps = {
  env: process.env,
  run: promisify(execFile),
  fetch,
  sleep: (ms: number) => sleep(ms),
  createModel,
  createEmbeddings,
  createGitHubClient,
};

const adaptDeps = { ...deps, env: process.env, glob: globFiles, realpath, createToolLister, createModel, createDeadLetterSink: createJsonlDeadLetterSink };

const commands = { 'collect-spec': collectSpec, collect, adapt, replay, spec, factory, revise, scorecard, 'pr-outcome': prOutcome, learn, ui };

const inTerminal = (process.stdin.isTTY as boolean | undefined) === true && stdoutIsTty;

async function shell(): Promise<number> {
  const { version } = z.object({ version: z.string() }).parse(JSON.parse(await readFile(PACKAGE_JSON, 'utf8')));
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
    catalog: catalogOf(commands),
    runCommand: createChildRunner({
      spawn,
      command: [process.execPath, ...process.execArgv, script],
      env: process.env,
      setRawMode: (on) => process.stdin.setRawMode(on),
      signals: process,
    }),
    readFile: deps.readFile,
    writeFile: deps.writeFile,
    listDir: listDirectory,
    home: homedir(),
    cwd: process.cwd(),
  });
}

const argv = process.argv.slice(2);

process.exitCode = argv.length === 0 && inTerminal
  ? await shell()
  : await runCli(argv, {
      commands: {
        'collect-spec': (args) => collectSpec(args, { ...deps, createSink: createJsonlObservationSink }),
        collect: (args) => collect(args, { ...deps, fetch, env: process.env, createSink: createJsonlObservationSink }),
        adapt: (args) => adapt(args, adaptDeps),
        replay: (args) => replay(args, adaptDeps),
        spec: (args) => spec(args, { ...deps, createToolLister }),
        factory: (args) => factory(args, { ...deps, ...agentDeps, glob: globFiles, memoryDir: MEMORY_DIR, createToolLister }),
        revise: (args) => revise(args, { ...deps, ...agentDeps, glob: globFiles, memoryDir: MEMORY_DIR, createToolLister }),
        scorecard: (args) => scorecard(args, { ...deps, ...agentDeps }),
        'pr-outcome': (args) => prOutcome(args, { ...deps, ...agentDeps, glob: globFiles }),
        learn: (args) => learn(args, { ...deps, ...agentDeps, createFixtureCheck }),
        ui: (args) => ui(args, { ...deps, listFiles, listen: createNodeListen(process), token: randomBytes(32).toString('hex') }),
      },
      stderr: deps.stderr,
    });
