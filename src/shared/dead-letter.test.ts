import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadAdaptSettingsFixture } from '../../test/fixtures.js';
import {
  createDeadLetter,
  createJsonlDeadLetterSink,
  createMemoryDeadLetterSink,
  type DeadLetterInput,
  DeadLetterSchema,
  type WorkItemDeadLetterInput,
} from './index.js';

const FAKE_KEY = 'sk-or-fake-0000000000000000';

const settings = await loadAdaptSettingsFixture();

type ModelDeadLetterInput = Extract<DeadLetterInput, { method: 'model'; window: unknown }>;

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
    const deadLetter = createDeadLetter(aDeadLetterInput(), settings);

    expect(deadLetter).toEqual({ id: expect.stringMatching(/^[0-9a-f]{16}$/), ...aDeadLetterInput() });
    expect(DeadLetterSchema.parse(deadLetter)).toEqual(deadLetter);
  });

  it('createDeadLetter_rulesFailure_hasNoAttemptsOrOutputAndMatchesSchema', () => {
    const { analyser, server, window, generatedAt } = aDeadLetterInput();

    const deadLetter = createDeadLetter({ analyser, method: 'rules', server, window, generatedAt, reason: 'boom' }, settings);

    expect(deadLetter).toEqual({ id: expect.stringMatching(/^[0-9a-f]{16}$/), analyser, method: 'rules', server, window, generatedAt, reason: 'boom' });
    expect(DeadLetterSchema.parse(deadLetter)).toEqual(deadLetter);
  });

  it('createDeadLetter_rulesFailureWithAttempts_isRejectedBySchema', () => {
    const { analyser, server, window, generatedAt } = aDeadLetterInput();
    const deadLetter = createDeadLetter({ analyser, method: 'rules', server, window, generatedAt, reason: 'boom' }, settings);

    expect(DeadLetterSchema.safeParse({ ...deadLetter, attempts: 1 }).success).toBe(false);
  });

  it('createDeadLetter_sameStepOtherMethod_changesId', () => {
    const { analyser, server, window, generatedAt, reason } = aDeadLetterInput();

    expect(createDeadLetter({ analyser, method: 'rules', server, window, generatedAt, reason }, settings).id).not.toBe(createDeadLetter(aDeadLetterInput(), settings).id);
  });

  it.each([
    ['Analyser', { analyser: 'tool-overlap' }],
    ['Server', { server: 'billing' }],
    ['Window', { window: { from: '2026-08-01T00:00:00Z', to: '2026-08-31T23:59:59Z' } }],
    ['GeneratedAt', { generatedAt: '2026-10-02T00:00:00.000Z' }],
  ] as const)('createDeadLetter_different%s_changesId', (_, overrides) => {
    expect(createDeadLetter(aDeadLetterInput(overrides), settings).id).not.toBe(createDeadLetter(aDeadLetterInput(), settings).id);
  });

  it('createDeadLetter_specStep_matchesSchemaAndHashesTheSpecVersions', () => {
    const { analyser, method, server, generatedAt, reason, attempts, promptVersion } = aDeadLetterInput({ analyser: 'renamed-operations' });
    const aSpecStep = (after: string) => createDeadLetter({ analyser, method, server, generatedAt, reason, attempts, promptVersion, spec: { before: '1.0.0', after } }, settings);

    expect(DeadLetterSchema.parse(aSpecStep('2.0.0'))).toEqual(aSpecStep('2.0.0'));
    expect(aSpecStep('2.0.0').id).not.toBe(aSpecStep('2.1.0').id);
  });

  it('createDeadLetter_bothWindowAndSpec_isRejectedBySchema', () => {
    const deadLetter = createDeadLetter(aDeadLetterInput(), settings);

    expect(DeadLetterSchema.safeParse({ ...deadLetter, spec: { before: '1.0.0', after: '2.0.0' } }).success).toBe(false);
  });

  it('createDeadLetter_sameInputWithOtherReason_keepsId', () => {
    expect(createDeadLetter(aDeadLetterInput({ reason: 'timeout' }), settings).id).toBe(createDeadLetter(aDeadLetterInput(), settings).id);
  });

  it.each([
    ['KeyShapedValue', `{"detail":"uses ${FAKE_KEY} to call payments"}`],
    ['NamedValue', '{"apiToken":"fake-0000-token-0000-value"}'],
  ])('createDeadLetter_outputWith%s_redactsIt', (_, output) => {
    const deadLetter = createDeadLetter(aDeadLetterInput({ output }), settings);

    expect(deadLetter.output).not.toContain(FAKE_KEY);
    expect(deadLetter.output).not.toContain('fake-0000-token-0000-value');
    expect(deadLetter.output).toMatch(/characters\)/);
  });

  it('createDeadLetter_outputOver4000Characters_isTruncatedTo4000', () => {
    const deadLetter = createDeadLetter(aDeadLetterInput({ output: 'x'.repeat(5_000) }), settings);

    expect(deadLetter.output).toHaveLength(4_000);
  });

  it('createDeadLetter_customOutputLimit_isTruncatedToIt', () => {
    const limited = { ...settings, report: { ...settings.report, deadLetterOutputChars: 10 } };

    expect(createDeadLetter(aDeadLetterInput({ output: 'x'.repeat(50) }), limited).output).toBe('x'.repeat(10));
  });

  it('createDeadLetter_outputWithAddedKeyShape_redactsIt', () => {
    const secretExposure = settings.analysers['secret-exposure'];
    const withSlack = {
      ...settings,
      analysers: { ...settings.analysers, 'secret-exposure': { ...secretExposure, keyShapes: [...secretExposure.keyShapes, { prefix: 'xoxb-', label: 'a Slack bot token' }] } },
    };
    const token = 'xoxb-fake0000000000000000';

    expect(createDeadLetter(aDeadLetterInput({ output: `"${token}"` }), settings).output).toContain(token);
    expect(createDeadLetter(aDeadLetterInput({ output: `"${token}"` }), withSlack).output).not.toContain(token);
  });

  it.each([0, 1.5])('createDeadLetter_promptVersion%s_isRejectedBySchema', (promptVersion) => {
    expect(DeadLetterSchema.safeParse({ ...createDeadLetter(aDeadLetterInput(), settings), promptVersion }).success).toBe(false);
  });

  it('createDeadLetter_noOutput_hasNoOutputField', () => {
    const { analyser, method, server, window, generatedAt, reason, attempts, promptVersion } = aDeadLetterInput();

    expect(createDeadLetter({ analyser, method, server, window, generatedAt, reason, attempts, promptVersion }, settings)).not.toHaveProperty('output');
  });
});

describe('createDeadLetter workItem', () => {
  const aWorkItemInput = (overrides: Partial<WorkItemDeadLetterInput> = {}): WorkItemDeadLetterInput => ({
    method: 'work-item',
    server: 'orders',
    generatedAt: '2026-10-01T09:30:00.000Z',
    reason: 'changes requested after 3 review rounds',
    agent: 'reviewer',
    step: 'review',
    workItem: '0123456789abcdef',
    ...overrides,
  });

  it('createDeadLetter_workItem_matchesSchema', () => {
    const deadLetter = createDeadLetter(aWorkItemInput(), settings);

    expect(deadLetter).toEqual({ id: expect.stringMatching(/^[0-9a-f]{16}$/), ...aWorkItemInput() });
    expect(DeadLetterSchema.parse(deadLetter)).toEqual(deadLetter);
  });

  it.each([
    ['WorkItem', { workItem: 'fedcba9876543210' }],
    ['Agent', { agent: 'tester' }],
    ['Step', { step: 'verify' }],
    ['GeneratedAt', { generatedAt: '2026-10-02T09:30:00.000Z' }],
  ] as const)('createDeadLetter_workItemWithDifferent%s_changesId', (_, overrides) => {
    expect(createDeadLetter(aWorkItemInput(overrides), settings).id).not.toBe(createDeadLetter(aWorkItemInput(), settings).id);
  });

  it('createDeadLetter_workItemReasonWithTestOutput_redactsAndTruncatesIt', () => {
    const limited = { ...settings, report: { ...settings.report, deadLetterOutputChars: 200 } };

    const deadLetter = createDeadLetter(aWorkItemInput({ reason: `npm test still fails:\nexpected ${FAKE_KEY}\n${'x'.repeat(500)}` }), limited);

    expect(deadLetter.reason).not.toContain(FAKE_KEY);
    expect(deadLetter.reason).toHaveLength(200);
  });

  it('createDeadLetter_workItemWithAnalyser_isRejectedBySchema', () => {
    expect(DeadLetterSchema.safeParse({ ...createDeadLetter(aWorkItemInput(), settings), analyser: 'tool-schema' }).success).toBe(false);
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
    const first = createDeadLetter(aDeadLetterInput(), settings);
    const second = createDeadLetter(aDeadLetterInput({ analyser: 'tool-overlap' }), settings);

    await sink.write(first);
    await sink.write(second);

    const lines = (await readFile(path, 'utf8')).trimEnd().split('\n');
    expect(lines.map((line) => DeadLetterSchema.parse(JSON.parse(line)))).toEqual([first, second]);
  });

  it('createMemoryDeadLetterSink_write_keepsDeadLetter', async () => {
    const sink = createMemoryDeadLetterSink();
    const deadLetter = createDeadLetter(aDeadLetterInput(), settings);

    await sink.write(deadLetter);

    expect(sink.deadLetters).toEqual([deadLetter]);
  });
});
