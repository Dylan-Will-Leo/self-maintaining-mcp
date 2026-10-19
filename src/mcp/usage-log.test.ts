import { describe, expect, it } from 'vitest';
import { InvalidAdaptInput, parseUsageLog } from './index.js';

const line = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    ts: '2026-09-01T10:00:00.000Z',
    userId: 'alice',
    sessionId: 'session-1',
    tool: 'get_order',
    argsHash: 'a'.repeat(64),
    durationMs: 42,
    outcome: 'ok',
    outputBytes: 120,
    ...overrides,
  });

describe('parseUsageLog', () => {
  it('parseUsageLog_validLines_returnsEvents', () => {
    const events = parseUsageLog(`${line()}\n${line({ tool: 'list_orders' })}\n`);

    expect(events.map((e) => e.tool)).toEqual(['get_order', 'list_orders']);
  });

  it('parseUsageLog_emptyText_returnsNoEvents', () => {
    expect(parseUsageLog('')).toEqual([]);
  });

  it('parseUsageLog_crlfLineEndings_returnsEvents', () => {
    expect(parseUsageLog(`${line()}\r\n${line()}\r\n`)).toHaveLength(2);
  });

  it.each([
    ['a schema violation', line({ outcome: 'maybe' })],
    ['malformed JSON', '{"ts":'],
  ])('parseUsageLog_%s_throwsWithLineNumber', (_, bad) => {
    const text = [line(), line(), bad, line({ outcome: 'nope' })].join('\n');

    expect(() => parseUsageLog(text)).toThrow(InvalidAdaptInput);
    expect(() => parseUsageLog(text)).toThrow(/line 3\b/);
  });
});
