import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { createRepoFixture, type RepoFixture } from './fixtures.js';

const run = promisify(execFile);

const git = async (repo: string, ...args: string[]) => (await run('git', args, { cwd: repo })).stdout.trim();

const npmRun = (repo: string, script: string) => run('npm', ['run', script], { cwd: repo, shell: process.platform === 'win32' });

describe('createRepoFixture', () => {
  const repos: RepoFixture[] = [];

  afterEach(async () => {
    await Promise.all(repos.splice(0).map((repo) => repo.cleanup()));
  });

  it.each([
    ['Test', 'test'],
    ['Lint', 'lint'],
    ['Typecheck', 'typecheck'],
  ])(
    'createRepoFixture_healthy_passesNpmRun%s',
    async (_, script) => {
      const repo = await createRepoFixture({ mcp: 'healthy', config: 'healthy' });
      repos.push(repo);

      await expect(npmRun(repo.path, script)).resolves.toBeDefined();
    },
    120_000,
  );

  it('createRepoFixture_looseSchema_hasCleanTreeAndOneCommit', async () => {
    const repo = await createRepoFixture({ mcp: 'loose-schema', config: 'healthy' });
    repos.push(repo);

    expect({
      status: await git(repo.path, 'status', '--porcelain'),
      commits: await git(repo.path, 'rev-list', '--count', 'HEAD'),
      files: (await git(repo.path, 'ls-files')).split('\n'),
    }).toEqual({
      status: '',
      commits: '1',
      files: [
        '.gitignore',
        'eslint.config.js',
        'fixture-hooks.ts',
        'package.json',
        'permissions.yaml',
        'server.yaml',
        'src/server.ts',
        'test/server.test.ts',
        'tool-snapshot.yaml',
        'tsconfig.json',
      ],
    });
  });
});
