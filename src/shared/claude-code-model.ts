import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BaseChatModel, type BindToolsInput } from '@langchain/core/language_models/chat_models';
import { AIMessageChunk, type BaseMessage } from '@langchain/core/messages';
import type { ChatResult } from '@langchain/core/outputs';
import { convertToOpenAITool } from '@langchain/core/utils/function_calling';
import { z } from 'zod';

export type ClaudeRunOptions = {
  readonly input: string;  // written to stdin
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
};

// Runs `claude` with args. Rejects on a timeout, or a failed exit that printed nothing.
export type ClaudeRun = (args: readonly string[], options: ClaudeRunOptions) => Promise<{ readonly stdout: string }>;

export type ClaudeCodeModelOptions = {
  readonly model: string;  // a Claude Code alias or id, such as sonnet
  readonly timeoutMs: number;
  readonly maxRetries: number;
  readonly childEnv: Readonly<Record<string, string>>;
  readonly run: ClaudeRun;
};

type BoundTool = { readonly name: string; readonly schema: Readonly<Record<string, unknown>> };

const OUTPUT_EXCERPT_CHARS = 500;
const STDERR_TAIL_CHARS = 2_000;

// The fields of `claude -p --output-format json` this reads. The rest of the envelope can change freely.
const EnvelopeSchema = z.looseObject({
  is_error: z.boolean(),
  subtype: z.string().optional(),
  result: z.string().optional(),
  structured_output: z.record(z.string(), z.unknown()).optional(),
  usage: z.looseObject({
    input_tokens: z.number().int().nonnegative(),
    output_tokens: z.number().int().nonnegative(),
    cache_creation_input_tokens: z.number().int().nonnegative().optional(),
    cache_read_input_tokens: z.number().int().nonnegative().optional(),
  }),
});

type Envelope = z.infer<typeof EnvelopeSchema>;

// No tools, no MCP servers, no settings files and no session on disk: the child only answers the prompt.
const ISOLATION_ARGS = ['-p', '--output-format', 'json', '--no-session-persistence', '--tools', '', '--strict-mcp-config', '--setting-sources', ''] as const;

export class ClaudeCodeChatModel extends BaseChatModel {
  constructor(
    private readonly options: ClaudeCodeModelOptions,
    private readonly tool?: BoundTool,
  ) {
    super({});
  }

  _llmType(): string {
    return 'claude-code';
  }

  override bindTools(tools: BindToolsInput[]): ClaudeCodeChatModel {
    const [only, ...rest] = tools;
    if (only === undefined || rest.length > 0) throw new Error(`ClaudeCodeChatModel answers with exactly one tool, got ${tools.length}`);
    const { function: fn } = convertToOpenAITool(only);
    // zod names its dialect in $schema, which the CLI's validator doesn't know, so it refuses the whole schema.
    const schema = Object.fromEntries(Object.entries(fn.parameters).filter(([key]) => key !== '$schema'));
    return new ClaudeCodeChatModel(this.options, { name: fn.name, schema });
  }

  async _generate(messages: BaseMessage[]): Promise<ChatResult> {
    const { tool } = this;
    if (tool === undefined) throw new Error('ClaudeCodeChatModel answers with exactly one tool: call it through withStructuredOutput');
    const envelope = await this.callWithRetries(this.argsFor(messages, tool), promptOf(messages));
    const { usage } = envelope;
    const inputTokens = usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
    const message = new AIMessageChunk({
      content: '',
      tool_calls: [{ name: tool.name, args: envelope.structured_output ?? {}, id: `claude-code-${tool.name}`, type: 'tool_call' }],
    });
    // @langchain/core 1.3 types usage_metadata as undefined on a default AIMessageChunk, so it is set untyped.
    Object.assign(message, { usage_metadata: { input_tokens: inputTokens, output_tokens: usage.output_tokens, total_tokens: inputTokens + usage.output_tokens } });
    return { generations: [{ text: '', message }] };
  }

  private argsFor(messages: readonly BaseMessage[], tool: BoundTool): string[] {
    const system = messages.filter((m) => m.type === 'system').map((m) => m.text).join('\n\n');
    return [...ISOLATION_ARGS, '--model', this.options.model, '--json-schema', JSON.stringify(tool.schema), ...(system === '' ? [] : ['--system-prompt', system])];
  }

  private async callWithRetries(args: readonly string[], input: string): Promise<Envelope> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.options.maxRetries; attempt += 1) {
      try {
        return await this.callOnce(args, input);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  }

  private async callOnce(args: readonly string[], input: string): Promise<Envelope> {
    const cwd = await mkdtemp(join(tmpdir(), 'claude-code-'));
    let stdout: string;
    try {
      ({ stdout } = await this.options.run(args, { input, cwd, env: this.options.childEnv, timeoutMs: this.options.timeoutMs }));
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
    return parseEnvelope(stdout);
  }
}

function promptOf(messages: readonly BaseMessage[]): string {
  return messages
    .filter((m) => m.type !== 'system')
    .map((m) => m.text)
    .join('\n\n');
}

function parseEnvelope(stdout: string): Envelope {
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch (error) {
    throw new Error(`claude -p did not print its JSON result: ${excerpt(stdout)}`, { cause: error });
  }
  const parsed = EnvelopeSchema.safeParse(json);
  if (!parsed.success) throw new Error(`claude -p printed an unexpected result: ${z.prettifyError(parsed.error)}`, { cause: parsed.error });
  const envelope = parsed.data;
  if (envelope.is_error) throw new Error(`claude -p failed: ${excerpt(envelope.result ?? envelope.subtype ?? '')}`);
  if (envelope.structured_output === undefined) throw new Error(`claude -p returned no structured output: ${excerpt(envelope.result ?? '')}`);
  return envelope;
}

const excerpt = (text: string): string => (text.length > OUTPUT_EXCERPT_CHARS ? `${text.slice(0, OUTPUT_EXCERPT_CHARS)}…` : text) || '(empty)';

// The real ClaudeRun: starts command plus args, writes input to stdin and kills the process at timeoutMs.
// A failed call that still printed its JSON result resolves, so the result's own error message reaches the caller.
export const createClaudeRun =
  (command: readonly string[] = ['claude']): ClaudeRun =>
  (args, { input, cwd, env, timeoutMs }) =>
    new Promise((resolve, reject) => {
      const [executable = 'claude', ...prefix] = command;
      const child = spawn(executable, [...prefix, ...args], { cwd, env: { ...env }, timeout: timeoutMs, killSignal: 'SIGKILL' });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString();
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL_CHARS);
      });
      child.on('error', reject);
      child.on('close', (code, signal) => {
        if (code === 0 || stdout.trim() !== '') resolve({ stdout });
        else reject(new Error(`${executable} ${signal === null ? `exited with code ${String(code)}` : `was killed by ${signal}`}${stderr === '' ? '' : `: ${stderr}`}`));
      });
      child.stdin.end(input);
    });
