import type { Stream } from 'node:stream';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { DEFAULT_INHERITED_ENV_VARS, StdioClientTransport, type StdioServerParameters } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { errorReason, redactSecrets, type SecretRules } from '../shared/index.js';
import type { ToolLister } from './rerun.js';

export const DEFAULT_TOOL_LIST_TIMEOUT_MS = 30_000;
const STDERR_TAIL_CHARS = 2_000;

// The SDK adds its own safe defaults (PATH, HOME, ...) to the env we pass. Model keys and GITHUB_TOKEN never reach
// the child, since the worktree holds agent-written code.
const CHILD_ENV = { NODE_ENV: 'test' } as const;
export const ALLOWED_CHILD_ENV: readonly string[] = [...DEFAULT_INHERITED_ENV_VARS, ...Object.keys(CHILD_ENV)];

export type ServerProcess = Transport & { readonly stderr?: Stream | null };
export type SpawnTransport = (params: StdioServerParameters) => ServerProcess;

export type ProcessToolListerOptions = {
  readonly command: readonly string[];  // pipeline.yaml tools.command: the executable, then its arguments
  readonly rules: SecretRules;  // the secret-exposure rules, to redact stderr
  readonly timeoutMs?: number;
  readonly spawnTransport?: SpawnTransport;
};

export class ToolListFailed extends Error {
  override readonly name = 'ToolListFailed';

  constructor(
    readonly command: readonly string[],
    reason: string,
    readonly stderr: string,
    options?: ErrorOptions,
  ) {
    super(`\`${command.join(' ')}\` did not list its tools: ${reason}${stderr === '' ? '' : `\nstderr:\n${stderr}`}`, options);
  }
}

const spawnStdio: SpawnTransport = (params) => new StdioClientTransport(params);

// A failed connect starts its own close without awaiting it. Sharing one close lets the finally wait for the kill.
function closingOnce(transport: ServerProcess): ServerProcess {
  const close = transport.close.bind(transport);
  let closing: Promise<void> | undefined;
  transport.close = () => (closing ??= close());
  return transport;
}

// Starts the server's own stdio command in the worktree, pages through tools/list and always stops the process.
export function createProcessToolLister({ command, rules, timeoutMs = DEFAULT_TOOL_LIST_TIMEOUT_MS, spawnTransport = spawnStdio }: ProcessToolListerOptions): ToolLister {
  const [executable, ...args] = command;
  if (executable === undefined) throw new Error('tools.command needs an executable');

  return {
    async listTools(worktree) {
      const transport = closingOnce(spawnTransport({ command: executable, args, cwd: worktree, env: { ...CHILD_ENV }, stderr: 'pipe' }));
      let stderr = '';
      transport.stderr?.on('data', (chunk: Buffer | string) => {
        stderr = (stderr + chunk.toString()).slice(-2 * STDERR_TAIL_CHARS);  // room for a secret cut at the edge
      });
      const client = new Client({ name: 'self-maintaining-mcp', version: '0.0.0' });
      const options = { signal: AbortSignal.timeout(timeoutMs), timeout: timeoutMs };
      try {
        await client.connect(transport, options);
        const tools: Tool[] = [];
        let cursor: string | undefined;
        do {
          const page = await client.listTools(cursor === undefined ? {} : { cursor }, options);
          tools.push(...page.tools);
          cursor = page.nextCursor;
        } while (cursor !== undefined);
        return tools;
      } catch (error) {
        throw new ToolListFailed(command, errorReason(error), redactSecrets(stderr, rules).slice(-STDERR_TAIL_CHARS), { cause: error });
      } finally {
        await transport.close();
      }
    },
  };
}
