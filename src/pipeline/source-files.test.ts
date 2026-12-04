import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { globFiles, readSourceFiles, type SourceFileDeps } from './source-files.js';

const deps: SourceFileDeps = {
  glob: globFiles,
  realpath,
  readFile: (path) => readFile(path, 'utf8'),
};

describe('readSourceFiles', () => {
  let root: string;
  let repo: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'source-files-'));
    repo = join(root, 'repo');
    await mkdir(join(repo, 'src', 'tools'), { recursive: true });
    await writeFile(join(repo, 'src', 'server.ts'), 'export const a = 1;\n');
    await writeFile(join(repo, 'src', 'tools', 'orders.ts'), 'export const b = 2;\n');
    await writeFile(join(repo, 'README.md'), '# repo\n');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('readSourceFiles_globs_returnsMatchesSortedWithRepoRelativePosixPaths', async () => {
    const files = await readSourceFiles(repo, ['src/**/*.ts'], deps);

    expect(files).toEqual([
      { path: 'src/server.ts', content: 'export const a = 1;\n' },
      { path: 'src/tools/orders.ts', content: 'export const b = 2;\n' },
    ]);
  });

  it('readSourceFiles_symlinkOutsideRepo_isNotRead', async () => {
    await writeFile(join(root, 'secret.ts'), 'export const KEY = 1;\n');
    await symlink(join(root, 'secret.ts'), join(repo, 'src', 'linked.ts'));

    const files = await readSourceFiles(repo, ['src/**/*.ts'], deps);

    expect(files.map((file) => file.path)).toEqual(['src/server.ts', 'src/tools/orders.ts']);
  });

  it('readSourceFiles_patternLeavingRepo_isNotRead', async () => {
    await writeFile(join(root, 'outside.ts'), 'export const c = 3;\n');

    const files = await readSourceFiles(repo, ['../*.ts', 'src/server.ts'], deps);

    expect(files.map((file) => file.path)).toEqual(['src/server.ts']);
  });

  it('readSourceFiles_sameFileFromTwoPatterns_isReadOnce', async () => {
    const files = await readSourceFiles(repo, ['src/*.ts', 'src/server.ts'], deps);

    expect(files.map((file) => file.path)).toEqual(['src/server.ts']);
  });
});
