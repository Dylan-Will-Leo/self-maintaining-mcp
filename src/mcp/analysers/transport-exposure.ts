import { findingId } from '../../shared/index.js';
import type { AnalyserSettings } from '../adapt-settings.js';
import type { Analyser } from '../analyser.js';
import type { RuleFinding } from '../finding.js';

const ANY_ORIGIN = '*';

type Exposure = { readonly field: 'host' | 'allowedOrigins' | 'sessionAuth'; readonly urgency: RuleFinding['urgency']; readonly title: string; readonly detail: string; readonly suggestion: string };

export function createTransportExposureAnalyser({ allInterfaces, urgency, sessionAuthUrgency, confidence }: AnalyserSettings<'transport-exposure'>): Analyser {
  return {
    name: 'transport-exposure',
    category: 'security',
    appliesTo: (ctx) => ctx.config.transport === 'http' && ctx.config.http !== undefined,
    analyse: (ctx) => {
      const { http } = ctx.config;
      if (http === undefined) return Promise.resolve([]);
      const exposures: Exposure[] = [];
      if (allInterfaces.includes(http.host)) {
        exposures.push({
          field: 'host',
          urgency,
          title: `HTTP server is bound to ${http.host}, every network interface`,
          detail: `bound to ${http.host}, all interfaces`,
          suggestion: 'Bind to 127.0.0.1 unless remote callers need the server.',
        });
      }
      if (http.allowedOrigins.length === 0 || http.allowedOrigins.includes(ANY_ORIGIN)) {
        exposures.push({
          field: 'allowedOrigins',
          urgency,
          title: 'HTTP server does not check the Origin header',
          detail: 'no Origin check',
          suggestion: 'List the exact origins of the agents that call the server, to block DNS rebinding.',
        });
      }
      if (http.sessionAuth === 'session-id') {
        exposures.push({
          field: 'sessionAuth',
          urgency: sessionAuthUrgency,
          title: 'HTTP server trusts the session ID as authentication',
          detail: 'sessionAuth: session-id, so anyone who learns a session ID can use the session. This applies to servers on MCP spec 2025-11-25 or earlier: 2026-07-28 has no protocol sessions',
          suggestion: 'Authenticate every request with the API key or OAuth token, and treat the session ID as an identifier only.',
        });
      }
      return Promise.resolve(exposures.map((exposure) => toFinding(exposure, confidence)));
    },
  };
}

function toFinding({ field, urgency, title, detail, suggestion }: Exposure, confidence: number): RuleFinding {
  const target = { kind: 'config', name: `http.${field}` } as const;
  return {
    id: findingId('transport-exposure', target),
    analyser: 'transport-exposure',
    category: 'security',
    urgency,
    confidence,
    target,
    title,
    evidence: [{ source: 'config', ref: `server.yaml http.${field}`, detail }],
    suggestion,
    related: [],
  };
}
