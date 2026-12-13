import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CommandCatalog } from './catalog.js';
import { latestReports, prepareArgv } from './command-args.js';

const CATALOG: CommandCatalog = {
  adapt: { usage: 'adapt usage', options: { server: { type: 'string' }, 'rules-only': { type: 'boolean' } } },
  factory: { usage: 'factory usage', options: { server: { type: 'string' }, report: { type: 'string', multiple: true }, 'dry-run': { type: 'boolean' } } },
  'collect-spec': { usage: 'collect-spec usage', options: { spec: { type: 'string' } } },
};

const SERVER = join('demo', 'servers', 'orders');
const REPORTS = join(SERVER, 'reports');
const FILES = ['2026-09-29-adapt.json', '2026-09-29-adapt.md', '2026-09-30-adapt.json', '2026-09-30-adapt.md', '2026-10-01-spec.json', '2026-09-01-spec.json', 'notes.txt'];

describe('latestReports', () => {
  it('latestReports_reportsOfBothKinds_picksTheNewestJsonOfEach', () => {
    expect(latestReports(FILES)).toEqual(['2026-09-30-adapt.json', '2026-10-01-spec.json']);
  });

  it('latestReports_replayedReportOnTheSameDay_prefersTheReplayedOne', () => {
    expect(latestReports(['2026-09-30-adapt.json', '2026-09-30-adapt-replayed.json'])).toEqual(['2026-09-30-adapt-replayed.json']);
  });

  it('latestReports_newerPlainReportThanReplayed_picksTheNewerDay', () => {
    expect(latestReports(['2026-09-30-adapt-replayed.json', '2026-10-31-adapt.json'])).toEqual(['2026-10-31-adapt.json']);
  });

  it('latestReports_noReports_isEmpty', () => {
    expect(latestReports(['notes.txt', '2026-09-30-adapt.md'])).toEqual([]);
  });
});

describe('prepareArgv', () => {
  it('prepareArgv_commandTakingServerWithoutOne_addsTheShellsServerFolder', () => {
    expect(prepareArgv(['adapt', '--rules-only'], { catalog: CATALOG, server: SERVER, reportFiles: [] })).toEqual({ argv: ['adapt', '--rules-only', '--server', SERVER] });
  });

  it.each([[['adapt', '--server', 'other']], [['adapt', '--server=other']]])('prepareArgv_serverGiven_%j_keepsIt', (argv) => {
    expect(prepareArgv(argv, { catalog: CATALOG, server: SERVER, reportFiles: [] })).toEqual({ argv });
  });

  it('prepareArgv_noShellServer_leavesTheArgumentsForTheCommandToCheck', () => {
    expect(prepareArgv(['adapt'], { catalog: CATALOG, reportFiles: [] })).toEqual({ argv: ['adapt'] });
  });

  it('prepareArgv_commandWithoutServerOption_addsNothing', () => {
    expect(prepareArgv(['collect-spec', '--spec', 'x.yaml'], { catalog: CATALOG, server: SERVER, reportFiles: [] })).toEqual({ argv: ['collect-spec', '--spec', 'x.yaml'] });
  });

  it('prepareArgv_unknownCommand_passesThroughForRunCliToReject', () => {
    expect(prepareArgv(['nope'], { catalog: CATALOG, server: SERVER, reportFiles: [] })).toEqual({ argv: ['nope'] });
  });

  it.each([[['factory', '--report', 'latest', '--dry-run']], [['factory', '--report=latest', '--dry-run']]])('prepareArgv_reportLatest_%j_becomesTheNewestReportOfEachKind', (argv) => {
    expect(prepareArgv(argv, { catalog: CATALOG, server: SERVER, reportFiles: FILES })).toEqual({
      argv: ['factory', '--report', join(REPORTS, '2026-09-30-adapt.json'), '--report', join(REPORTS, '2026-10-01-spec.json'), '--dry-run', '--server', SERVER],
    });
  });

  it('prepareArgv_reportLatestWithExplicitServer_usesThatServersReports', () => {
    const other = join('elsewhere', 'payments');

    expect(prepareArgv(['factory', '--server', other, '--report', 'latest'], { catalog: CATALOG, server: SERVER, reportFiles: ['2026-09-30-adapt.json'] })).toEqual({
      argv: ['factory', '--server', other, '--report', join(other, 'reports', '2026-09-30-adapt.json')],
    });
  });

  it('prepareArgv_reportLatestWithNoReports_isAnErrorNamingTheFolder', () => {
    expect(prepareArgv(['factory', '--report', 'latest'], { catalog: CATALOG, server: SERVER, reportFiles: [] })).toEqual({ error: `no reports in ${REPORTS}: run adapt or spec first` });
  });

  it('prepareArgv_reportLatestWithoutAServer_isAnError', () => {
    expect(prepareArgv(['factory', '--report', 'latest'], { catalog: CATALOG, reportFiles: [] })).toEqual({ error: '--report latest needs a server folder: /server <dir>' });
  });

  it('prepareArgv_reportFile_isKept', () => {
    expect(prepareArgv(['factory', '--report', 'a.json'], { catalog: CATALOG, server: SERVER, reportFiles: FILES })).toEqual({ argv: ['factory', '--report', 'a.json', '--server', SERVER] });
  });
});
