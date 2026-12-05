import { access, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { type ClaudeRun, type ClaudeRunOptions, ClaudeCodeChatModel, createClaudeRun } from './claude-code-model.js';

const ENVELOPE = await readFile(new URL('../../fixtures/llm/claude-code/envelope.json', import.meta.url), 'utf8');
const Finding = z.object({ tool: z.string(), urgency: z.enum(['low', 'high']) });
const CHILD_ENV = { PATH: '/usr/bin:/bin', HOME: '/home/fake' };
const MESSAGES = [new SystemMessage('You review MCP tools.'), new HumanMessage('Return the finding for list_orders.')];

type Call = { readonly args: readonly string[]; readonly options: ClaudeRunOptions; readonly cwdFiles: readonly string[] };

function aRun(...replies: readonly (string | Error)[]): { run: ClaudeRun; calls: Call[] } {
  const calls: Call[] = [];
  const run: ClaudeRun = async (args, options) => {
    calls.push({ args, options, cwdFiles: await readdir(options.cwd) });
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)] ?? ENVELOPE;
    if (reply instanceof Error) throw reply;
    return { stdout: reply };
  };
  return { run, calls };
}

const aModel = (run: ClaudeRun, maxRetries = 0) => new ClaudeCodeChatModel({ model: 'haiku', timeoutMs: 60_000, maxRetries, childEnv: CHILD_ENV, run });

const structured = (model: ClaudeCodeChatModel) => model.withStructuredOutput(Finding, { name: 'finding', method: 'functionCalling', includeRaw: true });

const envelopeWith = (fields: Record<string, unknown>): string => JSON.stringify({ ...(JSON.parse(ENVELOPE) as Record<string, unknown>), ...fields });

const exists = (path: string) => access(path).then(() => true, () => false);

describe('ClaudeCodeChatModel', () => {
  it('ClaudeCodeChatModel_structuredCall_returnsTheEnvelopesStructuredOutput', async () => {
    const { run } = aRun(ENVELOPE);

    const { parsed } = await structured(aModel(run)).invoke(MESSAGES);

    expect(parsed).toEqual({ urgency: 'low', tool: 'list_orders' });
  });

  it('ClaudeCodeChatModel_structuredCall_reportsTokenUsageWithCacheTokensAsInput', async () => {
    const { run } = aRun(ENVELOPE);

    const { raw } = await structured(aModel(run)).invoke(MESSAGES);

    expect(raw).toHaveProperty('usage_metadata', { input_tokens: 4387, output_tokens: 276, total_tokens: 4663 });
  });

  it('ClaudeCodeChatModel_call_passesTheIsolationArgsModelSchemaAndSystemPrompt', async () => {
    const { run, calls } = aRun(ENVELOPE);

    await structured(aModel(run)).invoke(MESSAGES);

    const [call] = calls;
    expect(call?.args).toEqual(
      expect.arrayContaining(['-p', '--output-format', 'json', '--no-session-persistence', '--model', 'haiku', '--tools', '', '--strict-mcp-config', '--setting-sources', '']),
    );
    const flag = (name: string) => call?.args[call.args.indexOf(name) + 1];
    expect(flag('--system-prompt')).toBe('You review MCP tools.');
    expect(JSON.parse(flag('--json-schema') ?? '')).toEqual(expect.objectContaining({ type: 'object', required: expect.arrayContaining(['tool', 'urgency']) }));
    expect(call?.options.input).toContain('Return the finding for list_orders.');
    expect(call?.options.timeoutMs).toBe(60_000);
  });

  it('ClaudeCodeChatModel_call_dropsTheSchemaDialectTheCliRejects', async () => {
    const { run, calls } = aRun(ENVELOPE);

    await structured(aModel(run)).invoke(MESSAGES);

    const args = calls[0]?.args ?? [];
    expect(JSON.parse(args[args.indexOf('--json-schema') + 1] ?? '{}')).not.toHaveProperty('$schema');
  });

  it('ClaudeCodeChatModel_call_runsInAnEmptyTempFolderItRemovesWithOnlyTheChildEnv', async () => {
    const { run, calls } = aRun(ENVELOPE);

    await structured(aModel(run)).invoke(MESSAGES);

    const [call] = calls;
    expect(call?.options.cwd.startsWith(tmpdir())).toBe(true);
    expect(call?.cwdFiles).toEqual([]);
    expect(await exists(call?.options.cwd ?? '')).toBe(false);
    expect(call?.options.env).toEqual(CHILD_ENV);
  });

  it.each([
    ['is_error', envelopeWith({ is_error: true, subtype: 'error_during_execution' })],
    ['no structured_output', envelopeWith({ structured_output: undefined })],
    ['output that is not JSON', 'Credit balance is too low'],
    ['a failed process', new Error('claude exited with code 1')],
  ])('ClaudeCodeChatModel_%s_throws', async (_name, reply) => {
    const { run } = aRun(reply);

    await expect(structured(aModel(run)).invoke(MESSAGES)).rejects.toThrow();
  });

  it('ClaudeCodeChatModel_failedProcess_removesItsTempFolder', async () => {
    const { run, calls } = aRun(new Error('claude timed out'));

    await expect(structured(aModel(run)).invoke(MESSAGES)).rejects.toThrow('claude timed out');

    expect(await exists(calls[0]?.options.cwd ?? '')).toBe(false);
  });

  it('ClaudeCodeChatModel_failureThenSuccess_retriesUpToMaxRetries', async () => {
    const { run, calls } = aRun(new Error('claude exited with code 1'), ENVELOPE);

    const { parsed } = await structured(aModel(run, 1)).invoke(MESSAGES);

    expect(parsed).toEqual({ urgency: 'low', tool: 'list_orders' });
    expect(calls).toHaveLength(2);
  });

  it('ClaudeCodeChatModel_twoToolsBound_throws', () => {
    const tool = (name: string) => ({ type: 'function' as const, function: { name, parameters: { type: 'object', properties: {} } } });

    expect(() => aModel(aRun().run).bindTools([tool('a'), tool('b')])).toThrow('one tool');
  });

  it('ClaudeCodeChatModel_noToolBound_throws', async () => {
    await expect(aModel(aRun(ENVELOPE).run).invoke(MESSAGES)).rejects.toThrow('one tool');
  });
});

describe('createClaudeRun', () => {
  const node = (script: string) => createClaudeRun([process.execPath, '-e', script, '--']);
  const options = { input: 'the prompt', cwd: tmpdir(), env: { PATH: process.env['PATH'] ?? '' }, timeoutMs: 10_000 };

  it('createClaudeRun_processSucceeds_resolvesItsStdoutAfterReadingStdin', async () => {
    const run = node("let s='';process.stdin.on('data',c=>s+=c).on('end',()=>process.stdout.write(JSON.stringify({stdin:s,args:process.argv.slice(1)})))");

    const { stdout } = await run(['-p', '--model', 'haiku'], options);

    expect(JSON.parse(stdout)).toEqual({ stdin: 'the prompt', args: ['-p', '--model', 'haiku'] });
  });

  it('createClaudeRun_processFailsWithoutOutput_rejectsWithItsStderr', async () => {
    const run = node("process.stderr.write('not logged in');process.exit(1)");

    await expect(run([], options)).rejects.toThrow('exited with code 1: not logged in');
  });

  it('createClaudeRun_processFailsAfterPrintingAResult_resolvesIt', async () => {
    const run = node("process.stdout.write('{\"is_error\":true}');process.exit(1)");

    await expect(run([], options)).resolves.toEqual({ stdout: '{"is_error":true}' });
  });

  it('createClaudeRun_processPastTheTimeout_isKilled', async () => {
    const run = node('setTimeout(() => {}, 60_000)');

    await expect(run([], { ...options, timeoutMs: 200 })).rejects.toThrow('was killed by SIGKILL');
  });
});
