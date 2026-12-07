import { findingId } from '../../shared/index.js';
import type { RuleFinding } from '../finding.js';
import { operationPointer, rawOperation } from '../raw-spec.js';
import type { SpecAnalyser } from '../spec-analyser.js';
import type { SpecAnalyserSettings } from '../spec-settings.js';
import type { SpecContext } from '../spec-context.js';
import type { OperationDelta } from '../spec-delta.js';

const NAME = 'deprecated-operations';
const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

type Sunset = { readonly date: string; readonly at: Date } | undefined;

type Settings = SpecAnalyserSettings<'deprecated-operations'>;

export function createDeprecatedOperationsAnalyser(settings: Settings): SpecAnalyser {
  return {
    name: NAME,
    category: 'compatibility',
    appliesTo: () => true,
    analyse: (ctx, delta, _signals, deps) =>
      Promise.resolve(delta.matched.filter((d) => d.deprecated).map((d) => toFinding(d, sunsetOf(ctx, d), deps.clock(), settings))),
  };
}

// A date that doesn't round-trip, such as 2026-02-30, counts as unparseable.
function sunsetOf(ctx: SpecContext, delta: OperationDelta): Sunset {
  const value = rawOperation(ctx.after, delta.operation)['x-sunset'];
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return undefined;
  const at = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(value) ? { date: value, at } : undefined;
}

function toFinding(delta: OperationDelta, sunset: Sunset, now: Date, settings: Settings): RuleFinding {
  const name = delta.operation.operationId ?? delta.operation.key;
  const target = { kind: 'operation', name } as const;
  const pointer = operationPointer(delta.operation);
  const tools = delta.tools.map((tool) => `\`${tool}\``).join(', ');
  const isBound = delta.tools.length > 0;
  const isPast = sunset !== undefined && sunset.at.getTime() <= now.getTime();
  const isNear = sunset !== undefined && sunset.at.getTime() - now.getTime() <= settings.sunsetWithinDays * DAY_MS;
  const what = isPast
    ? `Operation \`${name}\` passed its sunset on ${sunset.date}.`
    : `Operation \`${name}\` is deprecated, with ${sunset === undefined ? 'no sunset date' : `a sunset on ${sunset.date}`}.`;
  const who = isBound ? `${tools} ${isPast ? 'still ' : ''}${delta.tools.length === 1 ? 'calls' : 'call'} it.` : 'No tool calls it.';
  return {
    id: findingId(NAME, target),
    analyser: NAME,
    category: 'compatibility',
    urgency: !isBound ? 'low' : isNear ? 'high' : 'medium',
    confidence: settings.confidence,
    target,
    title: `${what} ${who}`,
    evidence: [
      { source: 'spec', ref: `${pointer}/deprecated`, detail: 'now deprecated' },
      { source: 'spec', ref: `${pointer}/x-sunset`, detail: sunset === undefined ? 'no sunset date' : `sunset ${sunset.date}` },
      ...delta.tools.map((tool) => ({ source: 'config' as const, ref: 'api-bindings.yaml', detail: `\`${tool}\` calls \`${name}\`` })),
    ],
    suggestion: !isBound
      ? 'Nothing to change: no tool calls it.'
      : isPast
        ? `Move ${tools} to a replacement now: the operation can be removed at any time.`
        : sunset === undefined
          ? `Plan to move ${tools} to a replacement.`
          : `Move ${tools} to a replacement before ${sunset.date}.`,
    related: [],
  };
}
