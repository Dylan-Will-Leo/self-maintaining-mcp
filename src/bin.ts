#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { collectSpec, createJsonlObservationSink } from './api/index.js';
import { runCli } from './cli.js';

const stderr = (line: string) => process.stderr.write(`${line}\n`);

process.exitCode = await runCli(process.argv.slice(2), {
  commands: {
    'collect-spec': (args) =>
      collectSpec(args, {
        clock: () => new Date(),
        readFile: (path) => readFile(path, 'utf8'),
        createSink: createJsonlObservationSink,
        stderr,
      }),
  },
  stderr,
});
