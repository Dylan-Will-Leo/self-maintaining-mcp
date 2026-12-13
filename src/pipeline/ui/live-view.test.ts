import { describe, expect, it } from 'vitest';
import { createLiveView } from './live-view.js';

const UP_AND_CLEAR = (rows: number) => `\u001b[${rows}A\u001b[0J`;

function aView(columns = 80) {
  const written: string[] = [];
  let now = 0;
  const view = createLiveView({ write: (text) => written.push(text), clock: () => new Date(now), columns, minIntervalMs: 100 });
  return { view, written, advance: (ms: number) => (now += ms) };
}

describe('createLiveView', () => {
  it('createLiveView_firstFrame_writesItAsIs', () => {
    const { view, written } = aView();

    view.update('a\nb');

    expect(written).toEqual(['a\nb']);
  });

  it('createLiveView_nextFrame_movesUpOverThePreviousOneAndClearsIt', () => {
    const { view, written, advance } = aView();

    view.update('a\nb');
    advance(100);
    view.update('c');

    expect(written).toEqual(['a\nb', `${UP_AND_CLEAR(2)}c`]);
  });

  it('createLiveView_frameWithinTheInterval_isSkipped', () => {
    const { view, written, advance } = aView();

    view.update('a');
    advance(50);
    view.update('b');

    expect(written).toEqual(['a']);
  });

  it('createLiveView_finish_alwaysWritesTheLastFrame', () => {
    const { view, written } = aView();

    view.update('a');
    view.finish('done');

    expect(written).toEqual(['a', `${UP_AND_CLEAR(1)}done`]);
  });

  it('createLiveView_lineWiderThanTheTerminal_countsTheRowsItWrapsTo', () => {
    const { view, written, advance } = aView(10);

    view.update(`${'x'.repeat(25)}\ny`);
    advance(100);
    view.update('z');

    expect(written[1]).toBe(`${UP_AND_CLEAR(4)}z`);
  });

  it('createLiveView_colourCodes_doNotCountTowardsTheWidth', () => {
    const { view, written, advance } = aView(10);

    view.update(`\u001b[32m${'x'.repeat(10)}\u001b[39m`);
    advance(100);
    view.update('z');

    expect(written[1]).toBe(`${UP_AND_CLEAR(1)}z`);
  });
});
