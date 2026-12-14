import { mkdir, mkdtemp, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { removeFixtureDir } from './repo-fixture.js';

describe('removeFixtureDir', () => {
  it('removeFixtureDir_folderWithNestedFiles_removesIt', async () => {
    const path = await mkdtemp(join(tmpdir(), 'remove-fixture-'));
    await mkdir(join(path, 'a/b'), { recursive: true });
    await writeFile(join(path, 'a/b/file.txt'), 'text');

    await removeFixtureDir(path);

    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('removeFixtureDir_missingFolder_resolves', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'remove-fixture-'));

    await expect(removeFixtureDir(join(parent, 'missing'))).resolves.toBeUndefined();
    await removeFixtureDir(parent);
  });
});
