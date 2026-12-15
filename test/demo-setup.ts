import { execFile } from 'node:child_process';
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { SpecObservation } from '../src/api/index.js';
import { serverFolderPaths } from '../src/pipeline/index.js';
import { createRepoFixture } from './fixtures.js';

const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url));
const SERVER = 'orders';
const REPO = 'orders-mcp';
// Older than any spec collect-spec records during the demo, so spec compares against v1.
const SEEDED_AT = '2026-01-01T00:00:00.000Z';

const STDIO_ENTRY = `import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';

await createServer().connect(new StdioServerTransport());
`;

export class DemoOutNotEmpty extends Error {
  constructor(readonly out: string) {
    super(`${out} is not empty: pick a new folder for the demo`);
    this.name = 'DemoOutNotEmpty';
  }
}

export type Demo = { readonly server: string; readonly repo: string };

const git = (cwd: string, ...args: readonly string[]) => promisify(execFile)('git', args, { cwd });

async function isEmpty(dir: string): Promise<boolean> {
  try {
    return (await readdir(dir)).length === 0;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return true;
    throw error;
  }
}

// out/repos/orders-mcp: the loose-schema server as a git repo with one commit on main, with a stdio entry point.
async function writeRepo(path: string): Promise<void> {
  const fixture = await createRepoFixture({ mcp: 'loose-schema', config: 'healthy', api: 'v1' });
  try {
    await writeFile(join(fixture.path, 'src', 'stdio.ts'), STDIO_ENTRY, 'utf8');
    await git(fixture.path, 'add', '--all');
    await git(fixture.path, 'commit', '--quiet', '--amend', '--no-edit');
    await cp(fixture.path, path, { recursive: true, verbatimSymlinks: true });
  } finally {
    await fixture.cleanup();
  }
}

// out/servers/orders: the orders folder, whose pipeline.yaml already names ../../repos/orders-mcp.
async function writeServerFolder(path: string): Promise<void> {
  await cp(join(FIXTURES, 'servers', SERVER), path, { recursive: true });
  const paths = serverFolderPaths(path);
  const pipeline = await readFile(paths.pipeline, 'utf8');
  await writeFile(paths.pipeline, pipeline.replace(/^# repo is set by .*\n/m, ''), 'utf8');
  await cp(join(FIXTURES, 'logs', 'overused-tool.jsonl'), paths.usageLog);
  const observation: SpecObservation = {
    kind: 'spec',
    collector: 'spec-source',
    collectedAt: SEEDED_AT,
    origin: 'ci',
    ref: 'demo-v1',
    spec: await readFile(join(FIXTURES, 'api', 'v1', 'openapi.yaml'), 'utf8'),
  };
  await writeFile(paths.observationLog, `${JSON.stringify(observation)}\n`, 'utf8');
}

export async function setUpDemo(out: string): Promise<Demo> {
  if (!(await isEmpty(out))) throw new DemoOutNotEmpty(out);
  const demo = { server: join(out, 'servers', SERVER), repo: join(out, 'repos', REPO) };
  await mkdir(join(out, 'repos'), { recursive: true });
  await writeRepo(demo.repo);
  await writeServerFolder(demo.server);
  return demo;
}
