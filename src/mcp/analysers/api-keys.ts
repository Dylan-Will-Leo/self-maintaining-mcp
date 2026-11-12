import { type Evidence, findingId } from '../../shared/index.js';
import type { AdaptSettings, AnalyserSettings } from '../adapt-settings.js';
import type { Analyser } from '../analyser.js';
import type { RuleFinding } from '../finding.js';
import { safeSpanOf } from '../quoted-span.js';
import type { UsageEvent } from '../usage-event.js';

type Weakness = {
  readonly field: 'keysInQuery' | 'maxKeyAgeDays';
  readonly urgency: RuleFinding['urgency'];
  readonly title: string;
  readonly detail: string;
  readonly suggestion: string;
};

const ROTATE = 'Set maxKeyAgeDays to 90 or less and rotate keys.';

export function createApiKeysAnalyser(settings: AnalyserSettings<'api-keys'>, { quotedSpanChars }: AdaptSettings['report']): Analyser {
  const { maxKeyAgeDays, keysInQueryUrgency, keyAgeUrgency, confidence } = settings;
  return {
    name: 'api-keys',
    category: 'security',
    appliesTo: (ctx) => ctx.config.auth.kind === 'api-key',
    analyse: (ctx) => {
      const { auth } = ctx.config;
      if (auth.kind !== 'api-key') {
        return Promise.resolve([]);
      }
      const weaknesses: Weakness[] = [];
      if (auth.keysInQuery) {
        weaknesses.push({
          field: 'keysInQuery',
          urgency: keysInQueryUrgency,
          title: 'API keys are accepted in the query string',
          detail: 'keys accepted in the query string',
          suggestion: 'Accept keys only in the Authorization header, so they stay out of URLs and logs.',
        });
      }
      if (auth.maxKeyAgeDays === undefined) {
        weaknesses.push({ field: 'maxKeyAgeDays', urgency: keyAgeUrgency, title: 'API keys never expire', detail: 'keys never expire', suggestion: ROTATE });
      } else if (auth.maxKeyAgeDays > maxKeyAgeDays) {
        weaknesses.push({
          field: 'maxKeyAgeDays',
          urgency: keyAgeUrgency,
          title: `API keys stay valid for ${auth.maxKeyAgeDays} days`,
          detail: `keys valid for ${auth.maxKeyAgeDays} days (threshold ${maxKeyAgeDays})`,
          suggestion: ROTATE,
        });
      }
      return Promise.resolve([...weaknesses.map((weakness) => toFinding(weakness, confidence)), ...sharedKeys(ctx.events, settings, quotedSpanChars)]);
    },
  };
}

function toFinding({ field, urgency, title, detail, suggestion }: Weakness, confidence: number): RuleFinding {
  const target = { kind: 'config', name: `auth.${field}` } as const;
  return {
    id: findingId('api-keys', target),
    analyser: 'api-keys',
    category: 'security',
    urgency,
    confidence,
    target,
    title,
    evidence: [{ source: 'config', ref: `server.yaml auth.${field}`, detail }],
    suggestion,
    related: [],
  };
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function sharedKeys(
  events: readonly UsageEvent[],
  { minClients, sharedKeyUrgency, confidence }: AnalyserSettings<'api-keys'>,
  quotedSpanChars: number,
): RuleFinding[] {
  const byUser = new Map<string, Map<string, UsageEvent[]>>();
  for (const event of events) {
    if (event.keyId === undefined) continue;
    const byKey = byUser.get(event.userId) ?? new Map<string, UsageEvent[]>();
    byKey.set(event.keyId, [...(byKey.get(event.keyId) ?? []), event]);
    byUser.set(event.userId, byKey);
  }
  return [...byUser]
    .sort(([a], [b]) => byText(a, b))
    .flatMap(([userId, byKey]): RuleFinding[] => {
      const evidence = [...byKey]
        .sort(([a], [b]) => byText(a, b))
        .flatMap(([keyId, keyEvents]): Evidence[] => {
          const clients = [...new Set(keyEvents.flatMap(({ clientName }) => (clientName === undefined ? [] : [clientName])))].sort();
          if (clients.length < minClients) return [];
          const stamps = keyEvents.map(({ ts }) => ts).sort();
          const count = stamps.length;
          return [{ source: 'logs', ref: `${stamps[0]}..${stamps.at(-1)}`, detail: `key ${keyId}: ${clients.map((name) => safeSpanOf(name, quotedSpanChars)).join(', ')} (${count} ${count === 1 ? 'call' : 'calls'})` }];
        });
      if (evidence.length === 0) return [];
      const target = { kind: 'grant', name: userId } as const;
      return [
        {
          id: findingId('api-keys', target),
          analyser: 'api-keys',
          category: 'security',
          urgency: sharedKeyUrgency,
          confidence,
          target,
          title: `${userId} shares one API key across clients`,
          evidence,
          suggestion: 'Issue one key per client, so each can be revoked and rotated alone.',
          related: [],
        },
      ];
    });
}
