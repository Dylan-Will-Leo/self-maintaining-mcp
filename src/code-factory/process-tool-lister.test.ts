import { fileURLToPath } from 'node:url';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import expectedTools from '../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { fixtureServerCommand, loadAdaptSettingsFixture } from '../../test/fixtures.js';
import { ALLOWED_CHILD_ENV } from './child-env.js';
import { createProcessToolLister, type SpawnTransport, ToolListFailed } from './process-tool-lister.js';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SPAWN_TIMEOUT = 20_000;
const OS_SET_ENV = ['__CF_USER_TEXT_ENCODING', 'LOGONSERVER', 'USERDOMAIN', 'WINDIR'];  // macOS and Windows add these to every process
const FAKE_KEY = 'sk_live_FAKE0000000000000000';
const { analysers } = await loadAdaptSettingsFixture();
const rules = analysers['secret-exposure'];

afterEach(() => {
  vi.unstubAllEnvs();
});

const nodeCommand = (script: string): string[] => [process.execPath, '-e', script];

// The default transport, recording each child's pid once it has started.
function spawnRecordingPids(pids: number[]): SpawnTransport {
  return (params) => {
    const transport = new StdioClientTransport(params);
    const start = transport.start.bind(transport);
    transport.start = async () => {
      await start();
      if (transport.pid !== null) pids.push(transport.pid);
    };
    return transport;
  };
}

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const aTool = (name: string): Tool => ({ name, inputSchema: { type: 'object' } });

// An in-process server that lists one tool per page.
function spawnPagedServer(pages: readonly Tool[][]): SpawnTransport {
  return () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const { server } = new McpServer({ name: 'paged', version: '1.0.0' }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, ({ params }) => {
      const page = Number(params?.cursor ?? 0);
      return { tools: pages[page] ?? [], ...(page + 1 < pages.length ? { nextCursor: String(page + 1) } : {}) };
    });
    void server.connect(serverTransport);
    return clientTransport;
  };
}

describe('createProcessToolLister', () => {
  it('listTools_healthyFixtureOverStdio_returnsExpectedTools', { timeout: SPAWN_TIMEOUT }, async () => {
    const pids: number[] = [];
    const lister = createProcessToolLister({ command: fixtureServerCommand('healthy'), rules, spawnTransport: spawnRecordingPids(pids) });

    const tools = await lister.listTools(REPO_ROOT);

    expect(tools).toEqual(expectedTools.tools);
    expect(pids.filter(isRunning)).toEqual([]);
  });

  it('listTools_secretsInParentEnv_childSeesOnlyAllowedNames', { timeout: SPAWN_TIMEOUT }, async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'fake-openrouter-key-0000');
    vi.stubEnv('GITHUB_TOKEN', 'fake-github-token-0000');
    const lister = createProcessToolLister({ command: fixtureServerCommand('env-names'), rules });

    const [tool] = await lister.listTools(REPO_ROOT);
    const names = z.array(z.string()).parse(JSON.parse(tool?.description ?? '[]'));

    expect(names).toContain('NODE_ENV');
    expect(names.filter((name) => ![...ALLOWED_CHILD_ENV, ...OS_SET_ENV].includes(name))).toEqual([]);
  });

  it('listTools_pagedToolList_followsNextCursorToTheEnd', async () => {
    const lister = createProcessToolLister({ command: ['paged'], rules, spawnTransport: spawnPagedServer([[aTool('a')], [aTool('b')], [aTool('c')]]) });

    const tools = await lister.listTools(REPO_ROOT);

    expect(tools.map((tool) => tool.name)).toEqual(['a', 'b', 'c']);
  });

  it('listTools_anyWorktree_spawnsCommandThereWithAllowedEnv', async () => {
    const spawnTransport = vi.fn(spawnPagedServer([[aTool('a')]]));
    const lister = createProcessToolLister({ command: ['npx', 'tsx', 'src/stdio.ts'], rules, spawnTransport });

    await lister.listTools('/repos/orders-mcp');

    expect(spawnTransport).toHaveBeenCalledWith({ command: 'npx', args: ['tsx', 'src/stdio.ts'], cwd: '/repos/orders-mcp', env: { NODE_ENV: 'test' }, stderr: 'pipe' });
  });

  it.each([
    ['exits early', nodeCommand('process.exit(3)')],
    ['writes no MCP', nodeCommand("console.log('not json-rpc')")],
    ['hangs past the timeout', nodeCommand('setInterval(() => {}, 1000)')],
  ])('listTools_commandThat%s_throwsToolListFailedAndLeavesNoChild', { timeout: SPAWN_TIMEOUT }, async (_, command) => {
    const pids: number[] = [];
    const lister = createProcessToolLister({ command, rules, timeoutMs: 1_000, spawnTransport: spawnRecordingPids(pids) });

    await expect(lister.listTools(REPO_ROOT)).rejects.toThrow(ToolListFailed);
    expect(pids).toHaveLength(1);
    expect(pids.filter(isRunning)).toEqual([]);
  });

  it('listTools_missingExecutable_throwsToolListFailed', async () => {
    const lister = createProcessToolLister({ command: ['no-such-mcp-server-0000'], rules });

    await expect(lister.listTools(REPO_ROOT)).rejects.toThrow(ToolListFailed);
  });

  it('listTools_failingCommand_reportsCommandAndRedactedStderrTail', { timeout: SPAWN_TIMEOUT }, async () => {
    const script = `process.stderr.write('x'.repeat(5000) + ' token = "${FAKE_KEY}"'); process.exit(1)`;
    const command = nodeCommand(script);
    const lister = createProcessToolLister({ command, rules });

    const failed = await lister.listTools(REPO_ROOT).catch((e: unknown) => e);

    if (!(failed instanceof ToolListFailed)) throw new Error(`expected ToolListFailed, got ${String(failed)}`);
    expect(failed.command).toEqual(command);
    expect(failed.stderr).not.toContain(FAKE_KEY);
    expect(failed.stderr).toContain("token = \"'sk…00' (28 characters)\"");
    expect(failed.stderr).toHaveLength(2_000);
    expect(failed.message).toContain(failed.stderr);
  });
});
