#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { createJsonlObservationSink } from './api/index.js';
import { collect, collectSpec, type CommandDeps, runCli } from './pipeline/index.js';

const deps: CommandDeps = {
  clock: () => new Date(),
  readFile: (path) => readFile(path, 'utf8'),
  writeFile: (path, text) => writeFile(path, text, 'utf8'),
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
};

process.exitCode = await runCli(process.argv.slice(2), {
  commands: {
    'collect-spec': (args) => collectSpec(args, { ...deps, createSink: createJsonlObservationSink }),
    collect: (args) => collect(args, { ...deps, fetch, env: process.env, createSink: createJsonlObservationSink }),
  },
  stderr: deps.stderr,
});
