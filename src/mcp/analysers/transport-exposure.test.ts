import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import { type AdaptContext, computeSignals, createMemoryDeadLetterSink, findingId, runAdapt, type ServerConfig } from '../index.js';
import { createTransportExposureAnalyser } from './transport-exposure.js';

const settings = await loadAdaptSettingsFixture();

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWithConfig = (config: string) => loadAdaptContextFixture({ mcp: 'healthy', config, logs: 'healthy' });

const analyse = (ctx: AdaptContext) => createTransportExposureAnalyser(settings.analysers['transport-exposure']).analyse(ctx, computeSignals(ctx.events), { clock, model: unusedModel() });

const withHttp = async (http: NonNullable<ServerConfig['http']>): Promise<AdaptContext> => {
  const ctx = await contextWithConfig('healthy');
  return { ...ctx, config: { ...ctx.config, http } };
};

describe('transport-exposure', () => {
  it('analyse_exposedTransport_flagsHostAndAllowedOrigins', async () => {
    const hostTarget = { kind: 'config', name: 'http.host' } as const;
    const originsTarget = { kind: 'config', name: 'http.allowedOrigins' } as const;

    expect(await analyse(await contextWithConfig('exposed-transport'))).toEqual([
      {
        id: findingId('transport-exposure', hostTarget),
        analyser: 'transport-exposure',
        category: 'security',
        urgency: 'high',
        confidence: 1,
        target: hostTarget,
        title: 'HTTP server is bound to 0.0.0.0, every network interface',
        evidence: [{ source: 'config', ref: 'server.yaml http.host', detail: 'bound to 0.0.0.0, all interfaces' }],
        suggestion: 'Bind to 127.0.0.1 unless remote callers need the server.',
        related: [],
      },
      {
        id: findingId('transport-exposure', originsTarget),
        analyser: 'transport-exposure',
        category: 'security',
        urgency: 'high',
        confidence: 1,
        target: originsTarget,
        title: 'HTTP server does not check the Origin header',
        evidence: [{ source: 'config', ref: 'server.yaml http.allowedOrigins', detail: 'no Origin check' }],
        suggestion: 'List the exact origins of the agents that call the server, to block DNS rebinding.',
        related: [],
      },
    ]);
  });

  it('analyse_sessionIdAsAuthentication_flagsOnlySessionAuthAsCritical', async () => {
    const target = { kind: 'config', name: 'http.sessionAuth' } as const;

    expect(await analyse(await contextWithConfig('session-auth'))).toEqual([
      {
        id: findingId('transport-exposure', target),
        analyser: 'transport-exposure',
        category: 'security',
        urgency: 'critical',
        confidence: 1,
        target,
        title: 'HTTP server trusts the session ID as authentication',
        evidence: [{ source: 'config', ref: 'server.yaml http.sessionAuth', detail: 'sessionAuth: session-id, so anyone who learns a session ID can use the session. This applies to servers on MCP spec 2025-11-25 or earlier: 2026-07-28 has no protocol sessions' }],
        suggestion: 'Authenticate every request with the API key or OAuth token, and treat the session ID as an identifier only.',
        related: [],
      },
    ]);
  });

  it('analyse_healthyConfig_returnsNoFindings', async () => {
    expect(await analyse(await contextWithConfig('healthy'))).toEqual([]);
  });

  it.each<[string, string, readonly string[], readonly string[]]>([
    ['ipv6AnyHost', '::', ['https://agent.example.test'], ['bound to ::, all interfaces']],
    ['wildcardOrigin', '127.0.0.1', ['https://agent.example.test', '*'], ['no Origin check']],
    ['localhost', 'localhost', ['https://agent.example.test'], []],
  ])('analyse_%s_flagsOnlyItsSetting', async (_, host, allowedOrigins, details) => {
    const findings = await analyse(await withHttp({ host, allowedOrigins, sessionAuth: 'per-request' }));

    expect(findings.flatMap((f) => f.evidence.map((e) => e.detail))).toEqual(details);
  });

  it('runAdapt_stdioConfig_skipsAnalyser', async () => {
    const ctx = await contextWithConfig('healthy');
    const stdio: ServerConfig = { name: ctx.config.name, transport: 'stdio', auth: ctx.config.auth };

    const report = await runAdapt({ ...ctx, config: stdio }, { settings, analysers: [createTransportExposureAnalyser(settings.analysers['transport-exposure'])], clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });

    expect(report.skipped).toEqual([{ analyser: 'transport-exposure', reason: 'does not apply' }]);
  });
});
