import { findingId } from '../../shared/index.js';
import type { Analyser } from '../analyser.js';
import type { RuleFinding } from '../finding.js';

export type ApiKeysThresholds = { readonly maxKeyAgeDays?: number };

type Weakness = {
  readonly field: 'keysInQuery' | 'maxKeyAgeDays';
  readonly urgency: RuleFinding['urgency'];
  readonly title: string;
  readonly detail: string;
  readonly suggestion: string;
};

const ROTATE = 'Set maxKeyAgeDays to 90 or less and rotate keys.';

export function createApiKeysAnalyser({ maxKeyAgeDays = 365 }: ApiKeysThresholds = {}): Analyser {
  return {
    name: 'api-keys',
    category: 'security',
    appliesTo: () => true,
    analyse: (ctx) => {
      const { auth } = ctx.config;
      const weaknesses: Weakness[] = [];
      if (auth.keysInQuery) {
        weaknesses.push({
          field: 'keysInQuery',
          urgency: 'high',
          title: 'API keys are accepted in the query string',
          detail: 'keys accepted in the query string',
          suggestion: 'Accept keys only in the Authorization header, so they stay out of URLs and logs.',
        });
      }
      if (auth.maxKeyAgeDays === undefined) {
        weaknesses.push({ field: 'maxKeyAgeDays', urgency: 'medium', title: 'API keys never expire', detail: 'keys never expire', suggestion: ROTATE });
      } else if (auth.maxKeyAgeDays > maxKeyAgeDays) {
        weaknesses.push({
          field: 'maxKeyAgeDays',
          urgency: 'medium',
          title: `API keys stay valid for ${auth.maxKeyAgeDays} days`,
          detail: `keys valid for ${auth.maxKeyAgeDays} days (threshold ${maxKeyAgeDays})`,
          suggestion: ROTATE,
        });
      }
      return Promise.resolve(weaknesses.map(toFinding));
    },
  };
}

function toFinding({ field, urgency, title, detail, suggestion }: Weakness): RuleFinding {
  const target = { kind: 'config', name: `auth.${field}` } as const;
  return {
    id: findingId('api-keys', target),
    analyser: 'api-keys',
    category: 'security',
    urgency,
    confidence: 1,
    target,
    title,
    evidence: [{ source: 'config', ref: `server.yaml auth.${field}`, detail }],
    suggestion,
    related: [],
  };
}
