#!/usr/bin/env node
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createJsonlObservationSink } from './api/index.js';
import { createProcessToolLister } from './code-factory/index.js';
import { createJsonlDeadLetterSink, createModel } from './mcp/index.js';
import type { SecretRules } from './shared/index.js';
import { adapt, collect, collectSpec, type CommandDeps, globFiles, runCli, spec } from './pipeline/index.js';

const createToolLister = (command: readonly string[], rules: SecretRules) => createProcessToolLister({ command, rules });

const deps: CommandDeps = {
  clock: () => new Date(),
  readFile: (path) => readFile(path, 'utf8'),
  writeFile: async (path, text) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text, 'utf8');
  },
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
};

process.exitCode = await runCli(process.argv.slice(2), {
  commands: {
    'collect-spec': (args) => collectSpec(args, { ...deps, createSink: createJsonlObservationSink }),
    collect: (args) => collect(args, { ...deps, fetch, env: process.env, createSink: createJsonlObservationSink }),
    adapt: (args) =>
      adapt(args, {
        ...deps,
        env: process.env,
        glob: globFiles,
        realpath,
        createToolLister,
        createModel,
        createDeadLetterSink: createJsonlDeadLetterSink,
      }),
    spec: (args) => spec(args, { ...deps, createToolLister }),
  },
  stderr: deps.stderr,
});
