import { describe, expect, it } from 'vitest';
import { parseLine } from './parse-line.js';

describe('parseLine', () => {
  it.each([[''], ['   '], ['\t']])('parseLine_blankLine_%j_isEmpty', (line) => {
    expect(parseLine(line)).toEqual({ kind: 'empty' });
  });

  it.each<[string, readonly string[]]>([
    ['adapt --rules-only', ['adapt', '--rules-only']],
    ['  adapt   --rules-only  ', ['adapt', '--rules-only']],
    ['factory --report "my report.json"', ['factory', '--report', 'my report.json']],
    ["factory --report 'my report.json'", ['factory', '--report', 'my report.json']],
    ['factory --report my\\ report.json', ['factory', '--report', 'my report.json']],
    ['spec --changelog "say \\"hi\\""', ['spec', '--changelog', 'say "hi"']],
    ["spec --changelog 'a\\b'", ['spec', '--changelog', 'a\\b']],
    ['adapt --server C:\\Users\\me\\orders', ['adapt', '--server', 'C:\\Users\\me\\orders']],
    ['adapt --since=""', ['adapt', '--since=']],
    ['adapt --server=a"b c"', ['adapt', '--server=ab c']],
  ])('parseLine_command_%j_splitsIntoArguments', (line, argv) => {
    expect(parseLine(line)).toEqual({ kind: 'command', argv });
  });

  it.each([['adapt "open'], ["adapt 'open"]])('parseLine_unterminatedQuote_%j_isAnError', (line) => {
    expect(parseLine(line)).toEqual({ kind: 'error', message: 'unterminated quote' });
  });

  it.each<[string, string, readonly string[]]>([
    ['/server ~/demo/servers/orders', 'server', ['~/demo/servers/orders']],
    ['/help', 'help', []],
    ['  /exit  ', 'exit', []],
    ['/nope a b', 'nope', ['a', 'b']],
  ])('parseLine_slashCommand_%j_namesItAndItsArguments', (line, name, args) => {
    expect(parseLine(line)).toEqual({ kind: 'slash', name, args });
  });
});
