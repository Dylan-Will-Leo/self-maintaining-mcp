import { describe, expect, it } from 'vitest';
import { loadFactoryRunFixture } from '../../../test/fixtures.js';
import { A_TERMINAL } from '../../../test/terminal.js';
import { createMemoryTraceSink } from '../../code-factory/index.js';
import { createFactoryProgressView } from './factory-progress-view.js';

const looseSchema = await loadFactoryRunFixture('loose-schema');

function aView(stepMs: number) {
  const stderr: string[] = [];
  const sink = createMemoryTraceSink();
  let now = Date.parse('2026-10-01T09:30:00.000Z');
  const clock = () => {
    const time = new Date(now);
    now += stepMs;
    return time;
  };
  const view = createFactoryProgressView(sink, { server: 'orders', workItems: looseSchema.run.workItems, dryRun: true }, { output: { write: (line) => stderr.push(line), options: { colour: false, width: A_TERMINAL.columns } }, clock });
  return { view, sink, stderr };
}

describe('createFactoryProgressView', () => {
  it('createFactoryProgressView_eachTrace_isWrittenToTheRunsSinkInOrder', async () => {
    const { view, sink } = aView(1_000);

    for (const trace of looseSchema.traces) await view.traces.write(trace);

    expect(sink.traces).toEqual(looseSchema.traces);
  });

  it('createFactoryProgressView_tracesSecondsApart_redrawsAfterEachAndEndsWithTheTotals', async () => {
    const { view, stderr } = aView(1_000);

    for (const trace of looseSchema.traces) await view.traces.write(trace);
    view.finish(looseSchema.run);

    expect(stderr).toHaveLength(1 + looseSchema.traces.length + 1);
    expect(stderr[0]).toContain('list_orders  tool-design  waiting');
    expect(stderr.at(-1)).toContain('1 committed · 0 for a person');
  });

  it('createFactoryProgressView_tracesInTheSameInstant_skipsRedrawsButStillDrawsTheEnd', async () => {
    const { view, stderr } = aView(0);

    for (const trace of looseSchema.traces) await view.traces.write(trace);
    view.finish(looseSchema.run);

    expect(stderr).toHaveLength(2);
    expect(stderr[1]).toContain('committed 6199c1f');
  });
});
