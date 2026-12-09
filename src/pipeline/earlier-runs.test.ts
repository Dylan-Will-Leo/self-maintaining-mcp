import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { InvalidReport } from '../code-factory/index.js';
import { readEarlierRuns } from './earlier-runs.js';
import { globFiles } from './source-files.js';

const deps = { readFile: (path: string) => readFile(path, 'utf8'), glob: globFiles };

describe('readEarlierRuns', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  });

  const aRunsDir = async (files: Record<string, string>): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'runs-'));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    await Promise.all(Object.entries(files).map(([name, text]) => writeFile(join(dir, name), text)));
    return dir;
  };

  it('readEarlierRuns_noRunsFolder_returnsNone', async () => {
    expect(await readEarlierRuns(join(tmpdir(), 'no-such-runs-folder'), deps)).toEqual([]);
  });

  it('readEarlierRuns_revisionFile_isLeftOut', async () => {
    const dir = await aRunsDir({ '0123456789abcdef-revision-1.json': '{}' });

    expect(await readEarlierRuns(dir, deps)).toEqual([]);
  });

  it('readEarlierRuns_runFileThatIsNotJson_throwsInvalidReportNamingIt', async () => {
    const dir = await aRunsDir({ '0123456789abcdef.json': 'not json' });

    await expect(readEarlierRuns(dir, deps)).rejects.toThrow(InvalidReport);
    await expect(readEarlierRuns(dir, deps)).rejects.toThrow('0123456789abcdef.json: not JSON');
  });
});
