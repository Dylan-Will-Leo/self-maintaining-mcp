import { describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';
import { loadReportFixture } from '../../test/fixtures.js';
import { CodeFactoryRunSchema } from './code-factory-run.js';
import { buildWorkItems } from './intake.js';
import type { CodeFactoryRun } from './run-code-factory.js';

const intake = buildWorkItems([await loadReportFixture('loose-schema')]);
const [workItem] = intake.workItems;
if (workItem === undefined) throw new Error('reports/loose-schema.json gives no work item');

const aRun = (): CodeFactoryRun => ({
  id: 'a1b2c3d4e5f60718',
  server: 'orders',
  branch: 'code-factory/orders-2026-10-01',
  workItems: intake.workItems,
  outcomes: [
    { workItem: workItem.id, status: 'committed', commit: 'c1', reviewRounds: 1, checks: [{ command: 'npm test', passed: true }], rerun: { analysers: ['tool-schema'], remaining: [], toConfirm: [] }, comments: [], handoffs: [] },
    { workItem: 'w2', status: 'dead-lettered', agent: 'tester', step: 'write-tests', deadLetter: 'd1', reason: 'the tests never failed' },
  ],
  needsPerson: intake.needsPerson,
  skipped: [{ finding: intake.needsPerson[0] ?? expect.fail('no finding left for a person'), reason: 'in-flight', pullRequest: 'https://github.example/acme/orders-mcp/pull/1' }],
  deadLetters: [],
  cost: { totalUsd: 0.01, inputTokens: 10, outputTokens: 5, byAgent: { 'tool-design': 0.01 }, byWorkItem: { [workItem.id]: 0.01 } },
  pullRequest: 'https://github.example/acme/orders-mcp/pull/2',
});

describe('CodeFactoryRunSchema', () => {
  it('CodeFactoryRunSchema_typeOfEveryRunWritten_isAccepted', () => {
    expectTypeOf<CodeFactoryRun>().toExtend<z.input<typeof CodeFactoryRunSchema>>();
  });

  it('CodeFactoryRunSchema_runWrittenAsJson_parsesKeepingEveryField', () => {
    const run = aRun();

    expect(CodeFactoryRunSchema.parse(JSON.parse(JSON.stringify(run)))).toEqual(run);
  });

  it('CodeFactoryRunSchema_runFromBeforeSkipped_parsesWithNoneSkipped', () => {
    const older: Record<string, unknown> = { ...aRun() };
    delete older['skipped'];

    expect(CodeFactoryRunSchema.parse(older).skipped).toEqual([]);
  });

  it('CodeFactoryRunSchema_unknownOutcomeStatus_fails', () => {
    expect(CodeFactoryRunSchema.safeParse({ ...aRun(), outcomes: [{ workItem: 'w1', status: 'merged' }] }).success).toBe(false);
  });
});
