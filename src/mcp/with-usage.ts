import { createHash } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js';
import {
  type CallToolResult,
  CallToolRequestSchema,
  CallToolResultSchema,
  ListToolsResultSchema,
  McpError,
  type ServerNotification,
  type ServerRequest,
} from '@modelcontextprotocol/sdk/types.js';
import { canonicalJson } from './canonical-json.js';
import type { Clock } from './clock.js';
import { grantCovers, isGrantExpired, type PermissionFile } from './permission-file.js';
import { CLIENT_NAME_MAX_CHARS, type UsageEvent } from './usage-event.js';
import type { UsageSink } from './usage-sink.js';

const ANONYMOUS = 'anonymous';
const UNAUTHENTICATED_CODE = -32001;
const PROBE_TOOL = 'with-usage-probe';

export class Unauthenticated extends McpError {
  constructor() {
    super(UNAUTHENTICATED_CODE, 'Unauthenticated: missing or unknown API key');
  }
}

export type UsageDeps = {
  readonly permissions: PermissionFile;
  readonly authenticate: (apiKey: string) => Promise<string | undefined>;
  readonly sink: UsageSink;
  readonly clock: Clock;
  readonly scanOutput: (text: string) => string[];
};

type Extra = RequestHandlerExtra<ServerRequest, ServerNotification>;
type RequestHandler = (request: unknown, extra: Extra) => Promise<unknown>;
type Recorded = Pick<UsageEvent, 'userId' | 'outcome' | 'errorCode' | 'outputBytes' | 'outputFlags' | 'keyId' | 'clientName'>;

const KEY_ID_CHARS = 12;

export function withUsage(server: McpServer, deps: UsageDeps): McpServer {
  const handlers = requestHandlers(server);
  if (!handlers.has('tools/call')) {
    server.registerTool(PROBE_TOOL, {}, () => ({ content: [] })).remove();
  }
  const callTool = handlerFor(handlers, 'tools/call');
  const listTools = handlerFor(handlers, 'tools/list');

  let connections = 0;
  const connect = server.connect.bind(server);
  server.connect = async (transport) => {
    connections += 1;
    await connect(transport);
  };

  const knownTools = async (extra: Extra) => {
    const { tools } = ListToolsResultSchema.parse(await listTools({ method: 'tools/list', params: {} }, extra));
    return new Set(tools.map((tool) => tool.name));
  };

  handlers.set('tools/call', async (request, extra) => {
    const parsed = CallToolRequestSchema.safeParse(request);
    if (!parsed.success) return callTool(request, extra);

    const started = deps.clock();
    const { name: tool, arguments: args = {} } = parsed.data.params;
    const record = ({ errorCode, outputFlags, ...rest }: Recorded) =>
      deps.sink.write({
        ts: started.toISOString(),
        sessionId: extra.sessionId ?? `connection-${connections}`,
        tool,
        argsHash: createHash('sha256').update(canonicalJson(args)).digest('hex'),
        durationMs: deps.clock().getTime() - started.getTime(),
        ...rest,
        ...(errorCode === undefined ? {} : { errorCode }),
        ...(outputFlags === undefined || outputFlags.length === 0 ? {} : { outputFlags }),
      });

    const apiKey = extra.authInfo?.token;
    const userId = apiKey === undefined ? undefined : await deps.authenticate(apiKey);
    if (apiKey === undefined || userId === undefined) {
      await record({ userId: ANONYMOUS, outcome: 'denied', errorCode: 'unauthenticated', outputBytes: 0 });
      throw new Unauthenticated();
    }
    const clientName = server.server.getClientVersion()?.name;
    const who = { userId, keyId: keyIdOf(apiKey), ...(clientName === undefined || clientName === '' ? {} : { clientName: cut(clientName) }) };

    if (!(await knownTools(extra)).has(tool)) {
      const result = CallToolResultSchema.parse(await callTool(request, extra));
      await record({ ...who, outcome: 'error', errorCode: 'unknown_tool', outputBytes: outputBytes(result) });
      return result;
    }

    if (!isGranted(deps.permissions, userId, tool, started)) {
      const result = permissionDenied(userId, tool);
      await record({ ...who, outcome: 'denied', outputBytes: outputBytes(result) });
      return result;
    }

    let result: CallToolResult;
    try {
      result = CallToolResultSchema.parse(await callTool(request, extra));
    } catch (error) {
      await record({ ...who, outcome: 'error', errorCode: 'protocol_error', outputBytes: 0 });
      throw error;
    }
    const output = { outputBytes: outputBytes(result), outputFlags: outputFlags(result, deps.scanOutput) };
    await record(result.isError === true ? { ...who, outcome: 'error', errorCode: 'tool_error', ...output } : { ...who, outcome: 'ok', ...output });
    return result;
  });

  return server;
}

// SDK 1.32 has no public hook around tools/call, so this reads Protocol's private handler map.
function requestHandlers(server: McpServer): Map<string, RequestHandler> {
  const handlers: unknown = Reflect.get(server.server, '_requestHandlers');
  if (!(handlers instanceof Map)) {
    throw new Error('withUsage: request handlers not found, @modelcontextprotocol/sdk internals changed');
  }
  return handlers as Map<string, RequestHandler>;
}

function handlerFor(handlers: ReadonlyMap<string, RequestHandler>, method: string): RequestHandler {
  const handler = handlers.get(method);
  if (handler === undefined) throw new Error(`withUsage: no ${method} handler registered`);
  return handler;
}

function isGranted(permissions: PermissionFile, userId: string, tool: string, now: Date): boolean {
  return permissions.grants.some((grant) => grant.userId === userId && !isGrantExpired(grant, now) && grantCovers(grant, tool));
}

const permissionDenied = (userId: string, tool: string): CallToolResult => ({
  content: [{ type: 'text', text: `PermissionDenied: ${userId} has no grant for ${tool}` }],
  isError: true,
});

// A short hash that tells keys apart in the log without the key being recoverable from it.
const keyIdOf = (apiKey: string) => createHash('sha256').update(apiKey).digest('hex').slice(0, KEY_ID_CHARS);

// The caller chooses its name, so it's cut to fit the log. Cut, not dropped, so a long name still counts as a client.
function cut(clientName: string): string {
  let kept = '';
  for (const char of clientName) {
    if (kept.length + char.length > CLIENT_NAME_MAX_CHARS) break;
    kept += char;
  }
  return kept;
}

const outputBytes = (result: CallToolResult) => Buffer.byteLength(JSON.stringify(result.content), 'utf8');

function outputFlags(result: CallToolResult, scan: UsageDeps['scanOutput']): string[] {
  const texts = [
    ...result.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])),
    ...(result.structuredContent === undefined ? [] : [canonicalJson(result.structuredContent)]),
  ];
  return [...new Set(texts.flatMap((text) => scan(text)))].sort();
}
