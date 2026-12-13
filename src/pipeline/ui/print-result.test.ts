import { describe, expect, it } from 'vitest';
import { A_TERMINAL, INTERACTIVE, NO_TERMINAL } from '../../../test/terminal.js';
import { printResult, summaryOutput } from './terminal.js';

const JSON_LINE = '{"findings":1}';

function print(terminal: typeof NO_TERMINAL, json: boolean) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const widths: number[] = [];
  printResult({ ...terminal, stdout: (line) => stdout.push(line), stderr: (line) => stderr.push(line) }, json, {
    jsonLine: JSON_LINE,
    render: ({ width }) => {
      widths.push(width);
      return 'summary';
    },
  });
  return { stdout, stderr, widths };
}

describe('printResult', () => {
  it.each<[string, typeof NO_TERMINAL, boolean, { stdout: string[]; stderr: string[]; widths: number[] }]>([
    ['stdout a terminal, no --json: the summary on stdout, at its width', INTERACTIVE, false, { stdout: ['summary'], stderr: [], widths: [90] }],
    ['stdout a terminal, --json: the JSON line only', INTERACTIVE, true, { stdout: [JSON_LINE], stderr: [], widths: [] }],
    ['stdout a pipe, stderr a terminal: the JSON line, and the summary on stderr at its width', A_TERMINAL, false, { stdout: [JSON_LINE], stderr: ['summary'], widths: [100] }],
    ['stdout a pipe, stderr a terminal, --json: the same', A_TERMINAL, true, { stdout: [JSON_LINE], stderr: ['summary'], widths: [100] }],
    ['no terminal: the JSON line only', NO_TERMINAL, false, { stdout: [JSON_LINE], stderr: [], widths: [] }],
    ['no terminal, --json: the JSON line only', NO_TERMINAL, true, { stdout: [JSON_LINE], stderr: [], widths: [] }],
  ])('printResult_%s', (_, terminal, json, expected) => {
    expect(print(terminal, json)).toEqual(expected);
  });
});

describe('summaryOutput', () => {
  it('summaryOutput_stdoutATerminal_writesToStdoutWithColourSetting', () => {
    const lines: string[] = [];

    const output = summaryOutput({ ...INTERACTIVE, colour: true, stdout: (line) => lines.push(line), stderr: () => undefined }, false);
    output?.write('x');

    expect([output?.options, lines]).toEqual([{ colour: true, width: 90 }, ['x']]);
  });
});
