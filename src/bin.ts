#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createJsonlObservationSink } from './api/index.js';
import { createFixtureCheck, createGitHubClient, createProcessToolLister } from './code-factory/index.js';
import { createJsonlDeadLetterSink, createModel } from './mcp/index.js';
import { createEmbeddings, type SecretRules } from './shared/index.js';
import {
  adapt,
  collect,
  collectSpec,
  colourEnabled,
  type CommandDeps,
  factory,
  globFiles,
  learn,
  prOutcome,
  replay,
  runCli,
  spec,
  terminalColumns,
} from './pipeline/index.js';

const MEMORY_DIR = fileURLToPath(new URL('../memory', import.meta.url));

const createToolLister = (command: readonly string[], rules: SecretRules) => createProcessToolLister({ command, rules });

// process.stderr's types say isTTY is always a boolean, but it is undefined when stderr is a pipe or a file.
const stderrIsTty = (process.stderr.isTTY as boolean | undefined) === true;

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
  columns: terminalColumns(stderrIsTty, process.stderr.columns),
  colour: colourEnabled(stderrIsTty, process.env),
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

process.exitCode = await runCli(process.argv.slice(2), {
  commands: {
    'collect-spec': (args) => collectSpec(args, { ...deps, createSink: createJsonlObservationSink }),
    collect: (args) => collect(args, { ...deps, fetch, env: process.env, createSink: createJsonlObservationSink }),
    adapt: (args) => adapt(args, adaptDeps),
    replay: (args) => replay(args, adaptDeps),
    spec: (args) => spec(args, { ...deps, createToolLister }),
    factory: (args) => factory(args, { ...deps, ...agentDeps, memoryDir: MEMORY_DIR, createToolLister }),
    'pr-outcome': (args) => prOutcome(args, { ...deps, ...agentDeps }),
    learn: (args) => learn(args, { ...deps, ...agentDeps, createFixtureCheck }),
  },
  stderr: deps.stderr,
});
