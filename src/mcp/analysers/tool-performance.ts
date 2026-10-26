import { type Evidence, findingId } from '../../shared/index.js';
import type { Analyser } from '../analyser.js';
import type { RuleFinding } from '../finding.js';
import type { ToolStats } from '../signals.js';

export type ToolPerformanceThresholds = {
  readonly minCalls?: number;
  readonly p95Ms?: number;
  readonly failureRate?: number;
};

const HIGH_FAILURE_RATE = 0.5;

export function createToolPerformanceAnalyser({
  minCalls = 20,
  p95Ms = 2000,
  failureRate = 0.05,
}: ToolPerformanceThresholds = {}): Analyser {
  const check = (name: string, stats: ToolStats): RuleFinding | undefined => {
    if (stats.calls < minCalls) return undefined;
    // tool_error and unknown_tool are agent mistakes, not server failures.
    const timeouts = stats.errorsByCode['timeout'] ?? 0;
    const protocolErrors = stats.errorsByCode['protocol_error'] ?? 0;
    const failures = timeouts + protocolErrors;
    const rate = failures / stats.calls;
    const isSlow = stats.p95Ms > p95Ms;
    const isFailing = rate > failureRate;
    if (!isSlow && !isFailing) return undefined;

    const evidence: Evidence[] = [];
    if (isSlow) {
      evidence.push({ source: 'logs', ref: name, detail: `p95 ${stats.p95Ms} ms over ${stats.calls} calls (threshold ${p95Ms} ms)` });
    }
    if (isFailing) {
      const rates = `(${percent(rate)}, threshold ${percent(failureRate)})`;
      const detail =
        protocolErrors === 0
          ? `${failures} of ${stats.calls} calls timed out ${rates}`
          : `${failures} of ${stats.calls} calls failed ${rates}: ${breakdown(timeouts, protocolErrors)}`;
      evidence.push({ source: 'logs', ref: name, detail });
    }
    const target = { kind: 'tool', name } as const;
    return {
      id: findingId('tool-performance', target),
      analyser: 'tool-performance',
      category: 'optimisation',
      urgency: rate > HIGH_FAILURE_RATE ? 'high' : 'medium',
      confidence: 0.9,
      target,
      title: `${name} is ${[...(isSlow ? ['slow'] : []), ...(isFailing ? ['failing'] : [])].join(' and ')}`,
      evidence,
      suggestion: [
        ...(isSlow ? [`Add pagination or caching to ${name} to cut its latency.`] : []),
        ...(isFailing && timeouts > 0 ? [`Make ${name} fail fast or raise the server timeout, so calls stop timing out.`] : []),
        ...(isFailing && protocolErrors > 0 ? [`Fix the errors ${name} throws, so calls stop failing.`] : []),
      ].join(' '),
      related: [],
    };
  };

  return {
    name: 'tool-performance',
    category: 'optimisation',
    appliesTo: () => true,
    analyse: (ctx, signals) =>
      Promise.resolve(
        ctx.tools.flatMap((tool) => {
          const stats = signals.tools.get(tool.name);
          const finding = stats === undefined ? undefined : check(tool.name, stats);
          return finding === undefined ? [] : [finding];
        }),
      ),
  };
}

const percent = (rate: number): string => `${Number((rate * 100).toFixed(1))}%`;

const breakdown = (timeouts: number, protocolErrors: number): string =>
  [...(timeouts > 0 ? [`${timeouts} timeout`] : []), `${protocolErrors} protocol_error`].join(', ');
