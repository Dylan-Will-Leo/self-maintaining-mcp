import { stripVTControlCharacters } from 'node:util';
import type { Clock } from '../../shared/index.js';

export type LiveViewOptions = {
  readonly write: (text: string) => void;  // ends the text with a newline, as CommandDeps.stderr does
  readonly clock: Clock;
  readonly columns: number;
  readonly minIntervalMs: number;
};

export type LiveView = {
  readonly update: (frame: string) => void;  // skipped when the last frame was drawn under minIntervalMs ago
  readonly finish: (frame: string) => void;  // always drawn
};

export const DEFAULT_REDRAW_INTERVAL_MS = 100;

const ESC = '\u001b[';

// The terminal rows a frame takes, counting lines that wrap.
function rowsOf(frame: string, columns: number): number {
  return frame.split('\n').reduce((rows, line) => rows + Math.max(1, Math.ceil(stripVTControlCharacters(line).length / columns)), 0);
}

// Redraws a block of lines in place: each frame moves the cursor up over the last one and clears to the end of the screen.
export function createLiveView({ write, clock, columns, minIntervalMs }: LiveViewOptions): LiveView {
  let drawn: { readonly rows: number; readonly at: number } | undefined;
  const draw = (frame: string): void => {
    write(drawn === undefined ? frame : `${ESC}${drawn.rows}A${ESC}0J${frame}`);
    drawn = { rows: rowsOf(frame, columns), at: clock().getTime() };
  };
  return {
    update: (frame) => {
      if (drawn !== undefined && clock().getTime() - drawn.at < minIntervalMs) return;
      draw(frame);
    },
    finish: draw,
  };
}
