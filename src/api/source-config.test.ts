import { describe, expect, it } from 'vitest';
import { loadSourceConfigFixture } from '../../test/fixtures.js';
import { ApiSourceConfigSchema, InvalidApiInput, parseApiInput } from './index.js';

const aSourceConfig = (): Record<string, unknown> => ({
  probeTag: 'self-maintaining-mcp',
  spec: { url: 'https://api.orders.example.com/openapi.yaml' },
  sandbox: { baseUrl: 'https://sandbox.orders.example.com/v1', probeKeyEnv: 'ORDERS_SANDBOX_PROBE_KEY', maxCallsPerRun: 50 },
  production: {
    baseUrl: 'https://api.orders.example.com/v1',
    probeKeyEnv: 'ORDERS_PROBE_KEY',
    operations: ['getOrder', 'listOrders'],
    dailyBudget: 20,
  },
  gateway: {
    fields: { ts: 'timestamp', method: 'request.method', path: 'request.uri', status: 'response.status', durationMs: 'latencies.request' },
  },
});

const gatewayFields = () => (aSourceConfig().gateway as { fields: Record<string, string> }).fields;

const parse = (input: unknown) => parseApiInput(ApiSourceConfigSchema, input, 'api.yaml');

const withSection = (section: string, overrides: Record<string, unknown>) => {
  const config = aSourceConfig();
  return { ...config, [section]: { ...(config[section] as Record<string, unknown>), ...overrides } };
};

const without = (value: Record<string, unknown>, key: string) =>
  Object.fromEntries(Object.entries(value).filter(([k]) => k !== key));

describe('ApiSourceConfigSchema', () => {
  it('parse_everyCollectorEnabled_returnsConfig', () => {
    expect(parse(aSourceConfig())).toEqual(aSourceConfig());
  });

  it('parse_onlyProbeTag_returnsConfigWithNoCollectors', () => {
    expect(parse({ probeTag: 'self-maintaining-mcp' })).toEqual({ probeTag: 'self-maintaining-mcp' });
  });

  it.each([
    ['localhost', 'http://localhost:8080/v1'],
    ['a .test host', 'http://sandbox.orders.example.test/v1'],
  ])('parse_httpUrlOn%s_returnsConfig', (_, baseUrl) => {
    expect(parse(withSection('sandbox', { baseUrl })).sandbox?.baseUrl).toBe(baseUrl);
  });

  it.each<[string, () => unknown]>([
    ['missing probeTag', () => without(aSourceConfig(), 'probeTag')],
    ['probeTag with a space', () => ({ ...aSourceConfig(), probeTag: 'self maintaining' })],
    ['a probe key value', () => withSection('production', { probeKey: 'fake-probe-key' })],
    ['a lowercase probeKeyEnv', () => withSection('sandbox', { probeKeyEnv: 'orders_probe_key' })],
    ['an http production URL', () => withSection('production', { baseUrl: 'http://api.orders.example.com/v1' })],
    ['an http spec URL', () => withSection('spec', { url: 'http://api.orders.example.com/openapi.yaml' })],
    ['a non-URL baseUrl', () => withSection('sandbox', { baseUrl: 'sandbox.orders' })],
    ['a zero maxCallsPerRun', () => withSection('sandbox', { maxCallsPerRun: 0 })],
    ['a fractional dailyBudget', () => withSection('production', { dailyBudget: 2.5 })],
    ['no production operations', () => withSection('production', { operations: [] })],
    ['a missing gateway field', () => ({ ...aSourceConfig(), gateway: { fields: { ts: 'timestamp' } } })],
    ['a gateway field that is not a dotted path', () => withSection('gateway', { fields: { ...gatewayFields(), path: 'request..uri' } })],
    ['an unknown top-level key', () => ({ ...aSourceConfig(), webhook: 'https://example.com' })],
  ])('parse_%s_throwsInvalidApiInput', (_, input) => {
    expect(() => parse(input())).toThrow(InvalidApiInput);
  });

  it('parse_invalidInput_namesTheSource', () => {
    expect(() => parse({})).toThrow(/^api\.yaml: /);
  });
});

describe('loadSourceConfigFixture', () => {
  it('loadSourceConfigFixture_v1_enablesEveryCollectorOnTestHosts', async () => {
    const config = await loadSourceConfigFixture('v1');

    expect(config).toEqual({
      probeTag: 'self-maintaining-mcp',
      spec: { url: 'https://api.orders.example.test/openapi.yaml' },
      sandbox: { baseUrl: 'https://sandbox.orders.example.test/v1', probeKeyEnv: 'ORDERS_SANDBOX_PROBE_KEY', maxCallsPerRun: 50 },
      production: {
        baseUrl: 'https://api.orders.example.test/v1',
        probeKeyEnv: 'ORDERS_PROBE_KEY',
        operations: ['getOrder', 'listOrders'],
        dailyBudget: 20,
      },
      gateway: {
        fields: {
          ts: 'timestamp',
          method: 'request.method',
          path: 'request.uri',
          status: 'response.status',
          durationMs: 'latencies.request',
          probe: 'request.headers.x-probe',
        },
      },
    });
  });
});
