import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDeadLetter,
  createJsonlDeadLetterSink,
  createMemoryDeadLetterSink,
  type DeadLetterInput,
  DeadLetterSchema,
} from './index.js';

const FAKE_KEY = 'sk-or-fake-0000000000000000';

type ModelDeadLetterInput = Extract<DeadLetterInput, { method: 'model' }>;

const aDeadLetterInput = (overrides: Partial<ModelDeadLetterInput> = {}): ModelDeadLetterInput => ({
  analyser: 'tool-naming',
  method: 'model',
  server: 'orders',
  window: { from: '2026-09-01T00:00:00Z', to: '2026-09-30T23:59:59Z' },
  generatedAt: '2026-10-01T00:00:00.000Z',
  reason: 'invalid output: target cancel_order is not one of the allowed targets',
  attempts: 2,
  promptVersion: 1,
  output: '{"findings":[{"target":"cancel_order"}]}',
  ...overrides,
});

describe('createDeadLetter', () => {
  it('createDeadLetter_validInput_returnsDeadLetterMatchingSchema', () => {
    const deadLetter = createDeadLetter(aDeadLetterInput());

    expect(deadLetter).toEqual({ id: expect.stringMatching(/^[0-9a-f]{16}$/), ...aDeadLetterInput() });
    expect(DeadLetterSchema.parse(deadLetter)).toEqual(deadLetter);
  });

  it('createDeadLetter_rulesFailure_hasNoAttemptsOrOutputAndMatchesSchema', () => {
    const { analyser, server, window, generatedAt } = aDeadLetterInput();

    const deadLetter = createDeadLetter({ analyser, method: 'rules', server, window, generatedAt, reason: 'boom' });

    expect(deadLetter).toEqual({ id: expect.stringMatching(/^[0-9a-f]{16}$/), analyser, method: 'rules', server, window, generatedAt, reason: 'boom' });
    expect(DeadLetterSchema.parse(deadLetter)).toEqual(deadLetter);
  });

  it('createDeadLetter_rulesFailureWithAttempts_isRejectedBySchema', () => {
    const { analyser, server, window, generatedAt } = aDeadLetterInput();
    const deadLetter = createDeadLetter({ analyser, method: 'rules', server, window, generatedAt, reason: 'boom' });

    expect(DeadLetterSchema.safeParse({ ...deadLetter, attempts: 1 }).success).toBe(false);
  });

  it('createDeadLetter_sameStepOtherMethod_changesId', () => {
    const { analyser, server, window, generatedAt, reason } = aDeadLetterInput();

    expect(createDeadLetter({ analyser, method: 'rules', server, window, generatedAt, reason }).id).not.toBe(createDeadLetter(aDeadLetterInput()).id);
  });

  it.each([
    ['Analyser', { analyser: 'tool-overlap' }],
    ['Server', { server: 'billing' }],
    ['Window', { window: { from: '2026-08-01T00:00:00Z', to: '2026-08-31T23:59:59Z' } }],
    ['GeneratedAt', { generatedAt: '2026-10-02T00:00:00.000Z' }],
  ] as const)('createDeadLetter_different%s_changesId', (_, overrides) => {
    expect(createDeadLetter(aDeadLetterInput(overrides)).id).not.toBe(createDeadLetter(aDeadLetterInput()).id);
  });

  it('createDeadLetter_sameInputWithOtherReason_keepsId', () => {
    expect(createDeadLetter(aDeadLetterInput({ reason: 'timeout' })).id).toBe(createDeadLetter(aDeadLetterInput()).id);
  });

  it.each([
    ['KeyShapedValue', `{"detail":"uses ${FAKE_KEY} to call payments"}`],
    ['NamedValue', '{"apiToken":"fake-0000-token-0000-value"}'],
  ])('createDeadLetter_outputWith%s_redactsIt', (_, output) => {
    const deadLetter = createDeadLetter(aDeadLetterInput({ output }));

    expect(deadLetter.output).not.toContain(FAKE_KEY);
    expect(deadLetter.output).not.toContain('fake-0000-token-0000-value');
    expect(deadLetter.output).toMatch(/characters\)/);
  });

  it('createDeadLetter_outputOver4000Characters_isTruncatedTo4000', () => {
    const deadLetter = createDeadLetter(aDeadLetterInput({ output: 'x'.repeat(5_000) }));

    expect(deadLetter.output).toHaveLength(4_000);
  });

  it.each([0, 1.5])('createDeadLetter_promptVersion%s_isRejectedBySchema', (promptVersion) => {
    expect(DeadLetterSchema.safeParse({ ...createDeadLetter(aDeadLetterInput()), promptVersion }).success).toBe(false);
  });

  it('createDeadLetter_noOutput_hasNoOutputField', () => {
    const { analyser, method, server, window, generatedAt, reason, attempts, promptVersion } = aDeadLetterInput();

    expect(createDeadLetter({ analyser, method, server, window, generatedAt, reason, attempts, promptVersion })).not.toHaveProperty('output');
  });
});

describe('dead letter sinks', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'dead-letters-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('createJsonlDeadLetterSink_twoWrites_appendsOneLineEach', async () => {
    const path = join(dir, 'dead-letters.jsonl');
    const sink = createJsonlDeadLetterSink(path);
    const first = createDeadLetter(aDeadLetterInput());
    const second = createDeadLetter(aDeadLetterInput({ analyser: 'tool-overlap' }));

    await sink.write(first);
    await sink.write(second);

    const lines = (await readFile(path, 'utf8')).trimEnd().split('\n');
    expect(lines.map((line) => DeadLetterSchema.parse(JSON.parse(line)))).toEqual([first, second]);
  });

  it('createMemoryDeadLetterSink_write_keepsDeadLetter', async () => {
    const sink = createMemoryDeadLetterSink();
    const deadLetter = createDeadLetter(aDeadLetterInput());

    await sink.write(deadLetter);

    expect(sink.deadLetters).toEqual([deadLetter]);
  });
});
