import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJsonlDeadLetterSink } from '../src/mcp/index.js';
import { globFiles, listFiles, type RegistryDeps } from '../src/pipeline/index.js';
import { unusedModel } from './fake-model.js';
import { fixtureToolLister } from './fixtures.js';
import { NO_TERMINAL } from './terminal.js';

const MEMORY_DIR = fileURLToPath(new URL('../memory', import.meta.url));

const notUsed = (name: string) => (): never => {
  throw new Error(`${name} is not used in this test`);
};

/** Registry deps for a test: real files, the fixture tool lister, no terminal, and nothing that reaches the network or a model. */
export function aRegistryDeps(overrides: Partial<RegistryDeps> = {}): RegistryDeps {
  return {
    ...NO_TERMINAL,
    clock: () => new Date('2026-10-01T00:00:00.000Z'),
    readFile: (path) => readFile(path, 'utf8'),
    writeFile: async (path, text) => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text, 'utf8');
    },
    env: {},
    run: notUsed('run'),
    fetch: notUsed('fetch'),
    sleep: () => Promise.resolve(),
    glob: globFiles,
    realpath,
    memoryDir: MEMORY_DIR,
    createToolLister: () => fixtureToolLister,
    createModel: () => unusedModel(),
    createEmbeddings: notUsed('createEmbeddings'),
    createGitHubClient: notUsed('createGitHubClient'),
    createDeadLetterSink: createJsonlDeadLetterSink,
    createSink: notUsed('createSink'),
    createFixtureCheck: notUsed('createFixtureCheck'),
    listFiles,
    listen: notUsed('listen'),
    token: 'fake-token',
    newId: notUsed('newId'),
    ...overrides,
  };
}
