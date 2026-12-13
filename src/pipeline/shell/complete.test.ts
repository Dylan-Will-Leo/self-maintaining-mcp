import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CommandCatalog } from './catalog.js';
import { complete, type CompletionDeps, type DirEntry } from './complete.js';

const CATALOG: CommandCatalog = {
  adapt: { usage: 'adapt usage', options: { server: { type: 'string' }, since: { type: 'string' }, 'rules-only': { type: 'boolean' }, settings: { type: 'string' } } },
  factory: { usage: 'factory usage', options: { server: { type: 'string' }, report: { type: 'string', multiple: true }, 'dry-run': { type: 'boolean' } } },
  replay: { usage: 'replay usage', options: { server: { type: 'string' } } },
};

const SERVER = join('demo', 'servers', 'orders');

const TREE: Readonly<Record<string, readonly DirEntry[]>> = {
  '.': [
    { name: 'demo', isDirectory: true },
    { name: 'deploy.yaml', isDirectory: false },
    { name: 'README.md', isDirectory: false },
  ],
  demo: [{ name: 'servers', isDirectory: true }],
  [join('demo', 'servers')]: [
    { name: 'orders', isDirectory: true },
    { name: 'payments', isDirectory: true },
  ],
  [join(SERVER, 'reports')]: [
    { name: '2026-09-30-adapt.json', isDirectory: false },
    { name: '2026-09-30-adapt.md', isDirectory: false },
    { name: '2026-10-01-spec.json', isDirectory: false },
  ],
  [join('/home/me', 'demo')]: [{ name: 'servers', isDirectory: true }],
};

const deps = (server?: string): CompletionDeps => ({
  catalog: CATALOG,
  ...(server === undefined ? {} : { server }),
  home: '/home/me',
  listDir: (dir) => Promise.resolve(TREE[dir] ?? []),
});

describe('complete', () => {
  it.each<[string, readonly string[], string]>([
    ['', ['adapt', 'factory', 'replay', '/server', '/help', '/reports', '/exit'], ''],
    ['re', ['replay'], 're'],
    ['f', ['factory'], 'f'],
    ['/s', ['/server'], '/s'],
    ['/', ['/server', '/help', '/reports', '/exit'], '/'],
    ['zzz', [], 'zzz'],
  ])('complete_firstWord_%j_offersCommandsAndSlashCommands', async (line, hits, partial) => {
    expect(await complete(line, deps())).toEqual([hits, partial]);
  });

  it.each<[string, readonly string[], string]>([
    ['adapt --', ['--server', '--since', '--rules-only', '--settings'], '--'],
    ['adapt --s', ['--server', '--since', '--settings'], '--s'],
    ['adapt --rules-only --r', ['--rules-only'], '--r'],
    ['factory --d', ['--dry-run'], '--d'],
    ['nope --', [], '--'],
  ])('complete_flag_%j_offersTheCommandsFlags', async (line, hits, partial) => {
    expect(await complete(line, deps())).toEqual([hits, partial]);
  });

  it('complete_afterReportFlag_offersLatestAndTheServersReportFiles', async () => {
    const reports = join(SERVER, 'reports');

    expect(await complete('factory --report ', deps(SERVER))).toEqual([['latest', join(reports, '2026-09-30-adapt.json'), join(reports, '2026-10-01-spec.json')], '']);
  });

  it('complete_afterReportFlagWithPartial_filtersByWhatWasTyped', async () => {
    expect(await complete('factory --report la', deps(SERVER))).toEqual([['latest'], 'la']);
  });

  it('complete_afterReportFlagWithoutServer_offersLatestAndPaths', async () => {
    expect(await complete('factory --report d', deps())).toEqual([['demo/', 'deploy.yaml'], 'd']);
  });

  it.each<[string, readonly string[], string]>([
    ['adapt --server d', ['demo/', 'deploy.yaml'], 'd'],
    [`adapt --server demo/servers/`, [`demo/servers/orders/`, `demo/servers/payments/`], 'demo/servers/'],
    ['adapt --server demo/servers/o', ['demo/servers/orders/'], 'demo/servers/o'],
    ['/server ~/demo/s', ['~/demo/servers/'], '~/demo/s'],
    ['adapt --settings R', ['README.md'], 'R'],
  ])('complete_pathArgument_%j_offersMatchingEntries', async (line, hits, partial) => {
    expect(await complete(line, deps())).toEqual([hits, partial]);
  });

  it('complete_afterBooleanFlag_offersNoPaths', async () => {
    expect(await complete('adapt --rules-only d', deps())).toEqual([[], 'd']);
  });

  it('complete_missingFolder_offersNothing', async () => {
    expect(await complete('adapt --server nowhere/x', deps())).toEqual([[], 'nowhere/x']);
  });
});
