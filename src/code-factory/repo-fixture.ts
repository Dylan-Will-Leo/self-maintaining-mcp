import { cp, mkdir, mkdtemp, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Run } from './git-client.js';

export type RepoFixture = { readonly path: string; readonly cleanup: () => Promise<void> };

// api: an api/ fixture whose spec becomes api-snapshot.yaml, beside its api-bindings.yaml.
export type RepoFixtureInput = { readonly mcp: string; readonly config: string; readonly api?: string };

// root: this repo's checkout, which holds fixtures/ and the node_modules every fixture repo links.
export type RepoFixtureDeps = { readonly root: string; readonly run: Run };

const FIXTURE_GIT_CONFIG = [
  ['user.name', 'Fixture Author'],
  ['user.email', 'fixture@example.com'],
  ['commit.gpgsign', 'false'],
  ['core.autocrlf', 'false'],
] as const;

// Windows refuses to remove a folder while a process still runs in it (EBUSY, EPERM), as git can just after a test times out.
const REMOVE_RETRIES = 5;
const REMOVE_RETRY_DELAY_MS = 200;

export const removeFixtureDir = (path: string): Promise<void> =>
  rm(path, { recursive: true, force: true, maxRetries: REMOVE_RETRIES, retryDelay: REMOVE_RETRY_DELAY_MS });

export async function createRepoFixture({ mcp, config, api }: RepoFixtureInput, { root, run }: RepoFixtureDeps): Promise<RepoFixture> {
  const fixture = (relativePath: string) => join(root, 'fixtures', relativePath);
  const path = await mkdtemp(join(tmpdir(), `repo-${mcp}-`));
  const cleanup = () => removeFixtureDir(path);
  try {
    await cp(fixture('repos/template'), path, { recursive: true });
    await mkdir(join(path, 'src'));
    await cp(fixture(`mcp/${mcp}/server.ts`), join(path, 'src/server.ts'));
    await cp(fixture('mcp/fixture-hooks.ts'), join(path, 'fixture-hooks.ts'));
    const configDir = fixture(`config/${config}`);
    await Promise.all((await readdir(configDir)).map((file) => cp(join(configDir, file), join(path, file))));
    if (api !== undefined) {
      await cp(fixture(`api/${api}/openapi.yaml`), join(path, 'api-snapshot.yaml'));
      await cp(fixture(`api/${api}/api-bindings.yaml`), join(path, 'api-bindings.yaml'));
    }
    await symlink(join(root, 'node_modules'), join(path, 'node_modules'), 'junction');
    await commitFixtureRepo(path, run);
    return { path, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

// Makes path a git repo on main with everything in it committed once, as a fixture author.
export async function commitFixtureRepo(path: string, run: Run): Promise<void> {
  await run('git', ['init', '--quiet', '--initial-branch=main'], { cwd: path });
  for (const [key, value] of FIXTURE_GIT_CONFIG) await run('git', ['config', key, value], { cwd: path });
  await run('git', ['add', '--all'], { cwd: path });
  await run('git', ['commit', '--quiet', '--message', 'Initial commit'], { cwd: path });
}
