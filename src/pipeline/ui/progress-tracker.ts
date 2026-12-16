import type { CodeFactoryRun, TraceSink } from '../../code-factory/index.js';
import type { Clock } from '../../shared/index.js';
import { applyTrace, type FactoryProgress, type FactoryStart, finishFactoryProgress, startFactoryProgress } from './factory-progress.js';

export type ProgressTracker = {
  readonly traces: TraceSink;  // writes each trace to the run's sink, then reports the new state
  readonly finish: (run: CodeFactoryRun) => void;
};

/** Reports a run's progress state at the start, after each trace and at the end: the same states the terminal draws. */
export function trackProgress(sink: TraceSink, start: FactoryStart, deps: { readonly onProgress: (state: FactoryProgress) => void; readonly clock: Clock }): ProgressTracker {
  const startedAt = deps.clock().getTime();
  let progress = startFactoryProgress(start);
  deps.onProgress(progress);
  return {
    traces: {
      write: async (trace) => {
        await sink.write(trace);
        progress = applyTrace(progress, trace);
        deps.onProgress(progress);
      },
    },
    finish: (run) => {
      progress = finishFactoryProgress(progress, run, deps.clock().getTime() - startedAt);
      deps.onProgress(progress);
    },
  };
}
