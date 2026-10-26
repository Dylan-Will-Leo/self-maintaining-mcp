import { findingId } from '../../shared/index.js';
import type { Analyser } from '../analyser.js';
import type { RuleFinding } from '../finding.js';

const ALL_INTERFACES = new Set(['0.0.0.0', '::']);
const ANY_ORIGIN = '*';

type Exposure = { readonly field: 'host' | 'allowedOrigins'; readonly title: string; readonly detail: string; readonly suggestion: string };

export function createTransportExposureAnalyser(): Analyser {
  return {
    name: 'transport-exposure',
    category: 'security',
    appliesTo: (ctx) => ctx.config.transport === 'http' && ctx.config.http !== undefined,
    analyse: (ctx) => {
      const { http } = ctx.config;
      if (http === undefined) return Promise.resolve([]);
      const exposures: Exposure[] = [];
      if (ALL_INTERFACES.has(http.host)) {
        exposures.push({
          field: 'host',
          title: `HTTP server is bound to ${http.host}, every network interface`,
          detail: `bound to ${http.host}, all interfaces`,
          suggestion: 'Bind to 127.0.0.1 unless remote callers need the server.',
        });
      }
      if (http.allowedOrigins.length === 0 || http.allowedOrigins.includes(ANY_ORIGIN)) {
        exposures.push({
          field: 'allowedOrigins',
          title: 'HTTP server does not check the Origin header',
          detail: 'no Origin check',
          suggestion: 'List the exact origins of the agents that call the server, to block DNS rebinding.',
        });
      }
      return Promise.resolve(exposures.map(toFinding));
    },
  };
}

function toFinding({ field, title, detail, suggestion }: Exposure): RuleFinding {
  const target = { kind: 'config', name: `http.${field}` } as const;
  return {
    id: findingId('transport-exposure', target),
    analyser: 'transport-exposure',
    category: 'security',
    urgency: 'high',
    confidence: 1,
    target,
    title,
    evidence: [{ source: 'config', ref: `server.yaml http.${field}`, detail }],
    suggestion,
    related: [],
  };
}
