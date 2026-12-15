import { findingId } from '../../shared/index.js';
import { findOperation, type Operation } from '../api-spec.js';
import type { RuleFinding } from '../finding.js';
import type { ProbeSignal } from '../observation-signals.js';
import type { SpecAnalyser } from '../spec-analyser.js';
import type { SpecContext } from '../spec-context.js';
import { isDeprecated } from '../spec-delta.js';
import type { SpecAnalyserSettings } from '../spec-settings.js';
import { boundTools } from './bound-tools.js';
import { type Sunset, sunsetState } from './sunset.js';

const NAME = 'deprecation-headers';

type Settings = SpecAnalyserSettings<'deprecation-headers'>;

// RFC 9110 IMF-fixdate, the form RFC 8594 and RFC 9745 require: `Sun, 15 Nov 2026 00:00:00 GMT`.
const HTTP_DATE = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;
const EPOCH = /^@(-?\d{1,15})$/;

const code = (text: string) => `\`${text}\``;

const sunsetOf = (at: Date): Sunset => ({ date: at.toISOString().slice(0, 10), at });

function httpDate(value: string): Date | undefined {
  if (!HTTP_DATE.test(value)) return undefined;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) || at.toUTCString() !== value ? undefined : at;
}

// RFC 9745 sends `@<epoch seconds>`; earlier drafts sent an HTTP date.
function deprecationDate(value: string): Date | undefined {
  const epoch = EPOCH.exec(value)?.[1];
  return epoch === undefined ? httpDate(value) : new Date(Number(epoch) * 1000);
}

export function createDeprecationHeadersAnalyser(settings: Settings): SpecAnalyser {
  return {
    name: NAME,
    category: 'compatibility',
    appliesTo: () => true,
    analyse: (ctx, _delta, signals, deps) => {
      const announced = signals.probes.filter((p) => p.deprecation !== undefined || p.sunset !== undefined);
      const operations = [...new Set(announced.map((p) => p.operation))];
      return Promise.resolve(
        operations.flatMap((name) => {
          const operation = findOperation(ctx.after, name);
          if (operation === undefined || isDeprecated(ctx.after, operation)) return [];
          return [toFinding(ctx, operation, name, announced.filter((p) => p.operation === name), deps.clock(), settings)];
        }),
      );
    },
  };
}

function toFinding(ctx: SpecContext, operation: Operation, name: string, signals: readonly ProbeSignal[], now: Date, settings: Settings): RuleFinding {
  const sunsetValue = signals.find((p) => p.sunset !== undefined)?.sunset;
  const sunsetAt = sunsetValue === undefined ? undefined : httpDate(sunsetValue);
  const sunset = sunsetAt === undefined ? undefined : sunsetOf(sunsetAt);
  const { isPast, isNear } = sunsetState(sunset, now, settings.sunsetWithinDays);
  const tools = boundTools(ctx, operation);
  const isBound = tools.length > 0;
  const toolList = tools.map(code).join(', ');
  const target = { kind: 'operation', name } as const;
  const header = sunsetValue === undefined ? 'a `Deprecation` header' : 'a `Sunset` header';
  const when = sunset === undefined ? '' : isPast ? `, whose sunset ${sunset.date} has passed` : ` with a sunset on ${sunset.date}`;
  const reads = isBound ? ` ${toolList} ${tools.length === 1 ? 'calls' : 'call'} it.` : ' No tool calls it.';
  return {
    id: findingId(NAME, target),
    analyser: NAME,
    category: 'compatibility',
    urgency: isBound && isNear ? settings.nearSunsetUrgency : settings.urgency,
    confidence: settings.confidence,
    target,
    title: `${code(name)} responses carry ${header}${when}, but the spec doesn't mark it deprecated.${reads}`,
    evidence: [
      ...signals.flatMap((p) => {
        const ref = `${p.collector} ${p.operation} ${p.lastSeen}`;
        return [
          ...(p.deprecation === undefined ? [] : [{ source: 'probe' as const, ref, detail: headerDetail('Deprecation', p.deprecation, deprecationDate(p.deprecation)) }]),
          ...(p.sunset === undefined ? [] : [{ source: 'probe' as const, ref, detail: headerDetail('Sunset', p.sunset, httpDate(p.sunset)) }]),
        ];
      }),
      ...tools.map((tool) => ({ source: 'config' as const, ref: 'api-bindings.yaml', detail: `${code(tool)} calls ${code(name)}` })),
    ],
    suggestion: `${
      !isBound ? 'No tool needs to change.' : sunset === undefined ? `Plan to move ${toolList} to a replacement.` : isPast ? `Move ${toolList} to a replacement now.` : `Move ${toolList} to a replacement before ${sunset.date}.`
    } Ask the API's owner to mark ${code(name)} deprecated in the spec.`,
    related: [],
  };
}

const headerDetail = (header: string, value: string, at: Date | undefined): string =>
  at === undefined ? `${header}: ${value} (not a date)` : `${header}: ${value} (${at.toISOString().slice(0, 10)})`;
