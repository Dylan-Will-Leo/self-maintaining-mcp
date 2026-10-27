#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { collect, collectSpec, createJsonlObservationSink } from './api/index.js';
import { runCli } from './cli.js';

const stderr = (line: string) => process.stderr.write(`${line}\n`);
const stdout = (line: string) => process.stdout.write(`${line}\n`);
const clock = () => new Date();
const readText = (path: string) => readFile(path, 'utf8');

process.exitCode = await runCli(process.argv.slice(2), {
  commands: {
    'collect-spec': (args) => collectSpec(args, { clock, readFile: readText, createSink: createJsonlObservationSink, stderr }),
    collect: (args) =>
      collect(args, { clock, fetch, env: process.env, readFile: readText, createSink: createJsonlObservationSink, stdout, stderr }),
  },
  stderr,
});
