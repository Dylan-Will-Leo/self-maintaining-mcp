import type { CodeFactoryRun, TraceSink } from '../../code-factory/index.js';
import type { Clock } from '../../shared/index.js';
import { applyTrace, type FactoryStart, finishFactoryProgress, startFactoryProgress } from './factory-progress.js';
import { createLiveView, DEFAULT_REDRAW_INTERVAL_MS } from './live-view.js';
import { renderFactoryProgress } from './render-factory-progress.js';
import type { TerminalDeps } from './terminal.js';

export type FactoryProgressView = {
  readonly traces: TraceSink;  // writes each trace to the run's sink, then redraws
  readonly finish: (run: CodeFactoryRun) => void;
};

export type FactoryProgressViewDeps = TerminalDeps & { readonly clock: Clock };

/** Shows a run's progress on stderr while it writes its traces to `sink`. Only call it when stderr is a terminal. */
export function createFactoryProgressView(sink: TraceSink, start: FactoryStart, deps: FactoryProgressViewDeps): FactoryProgressView {
  const options = { colour: deps.colour, width: deps.columns };
  const view = createLiveView({ write: deps.stderr, clock: deps.clock, columns: deps.columns, minIntervalMs: DEFAULT_REDRAW_INTERVAL_MS });
  const startedAt = deps.clock().getTime();
  let progress = startFactoryProgress(start);
  view.update(renderFactoryProgress(progress, options));
  return {
    traces: {
      write: async (trace) => {
        await sink.write(trace);
        progress = applyTrace(progress, trace);
        view.update(renderFactoryProgress(progress, options));
      },
    },
    finish: (run) => {
      progress = finishFactoryProgress(progress, run, deps.clock().getTime() - startedAt);
      view.finish(renderFactoryProgress(progress, options));
    },
  };
}
