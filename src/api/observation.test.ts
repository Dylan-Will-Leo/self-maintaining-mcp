import { describe, expect, it } from 'vitest';
import { InvalidApiInput, ObservationSchema, parseApiInput } from './index.js';

const aSpecObservation = (): Record<string, unknown> => ({
  kind: 'spec',
  collector: 'spec-source',
  collectedAt: '2026-10-26T09:00:00.000Z',
  origin: 'ci',
  ref: '3f2c9a1',
  spec: 'openapi: 3.1.0\n',
});

const aProbeObservation = (): Record<string, unknown> => ({
  kind: 'probe',
  collector: 'sandbox-probe',
  collectedAt: '2026-10-26T09:00:00.000Z',
  operation: 'getOrder',
  status: 200,
  durationMs: 84,
  headers: { contentType: 'application/json', sunset: 'Sat, 14 Nov 2026 00:00:00 GMT' },
  shape: {
    type: 'object',
    properties: {
      orderId: { type: 'string' },
      totalCents: { type: 'integer' },
      lines: { type: 'array', items: { type: 'object', properties: { sku: { type: 'string' } } } },
      notes: { type: 'array' },
      refundedAt: { type: 'null' },
    },
  },
});

const aTrafficObservation = (): Record<string, unknown> => ({
  kind: 'traffic',
  collector: 'gateway-logs',
  hour: '2026-10-26T09:00:00.000Z',
  method: 'get',
  path: '/orders/{orderId}',
  operation: 'getOrder',
  status: 200,
  count: 412,
  p95Ms: 120,
});

const parse = (input: unknown) => parseApiInput(ObservationSchema, input, 'observation');

describe('ObservationSchema', () => {
  it.each([
    ['a spec observation', aSpecObservation],
    ['a probe observation', aProbeObservation],
    ['a probe observation with no shape', () => ({ ...without(aProbeObservation(), 'shape'), status: 304 })],
    ['an unreachable probe', () => ({ ...without(aProbeObservation(), 'shape'), status: 0, headers: {} })],
    ['a traffic observation', aTrafficObservation],
    ['traffic on a path no operation matches', () => ({ ...without(aTrafficObservation(), 'operation'), path: '/orders/{}/history' })],
  ])('parse_%s_returnsObservation', (_, valid) => {
    expect(parse(valid())).toEqual(valid());
  });

  it.each<[string, () => unknown]>([
    ['an unknown kind', () => ({ ...aSpecObservation(), kind: 'webhook' })],
    ['a spec observation from a probe', () => ({ ...aSpecObservation(), collector: 'sandbox-probe' })],
    ['an unknown spec origin', () => ({ ...aSpecObservation(), origin: 'email' })],
    ['an empty spec', () => ({ ...aSpecObservation(), spec: '' })],
    ['a non-UTC collectedAt', () => ({ ...aSpecObservation(), collectedAt: '2026-10-26T09:00:00+02:00' })],
    ['a probe from the gateway collector', () => ({ ...aProbeObservation(), collector: 'gateway-logs' })],
    ['a status above 599', () => ({ ...aProbeObservation(), status: 600 })],
    ['a negative duration', () => ({ ...aProbeObservation(), durationMs: -1 })],
    ['an unknown header', () => ({ ...aProbeObservation(), headers: { authorization: 'Bearer fake' } })],
    ['a shape with a value', () => ({ ...aProbeObservation(), shape: { type: 'string', value: 'Fake Customer A' } })],
    ['a shape with an example', () => ({ ...aProbeObservation(), shape: { type: 'integer', example: 4999 } })],
    ['a nested shape with a value', () => ({ ...aProbeObservation(), shape: { type: 'object', properties: { customer: { type: 'string', value: 'Fake Customer A' } } } })],
    ['an unknown shape type', () => ({ ...aProbeObservation(), shape: { type: 'date' } })],
    ['an upper-case method', () => ({ ...aTrafficObservation(), method: 'GET' })],
    ['a path without a leading slash', () => ({ ...aTrafficObservation(), path: 'orders' })],
    ['an hour not on the hour', () => ({ ...aTrafficObservation(), hour: '2026-10-26T09:30:00.000Z' })],
    ['a zero count', () => ({ ...aTrafficObservation(), count: 0 })],
    ['a traffic status of 0', () => ({ ...aTrafficObservation(), status: 0 })],
    ['a caller id on traffic', () => ({ ...aTrafficObservation(), userId: 'alice' })],
  ])('parse_%s_throwsInvalidApiInput', (_, input) => {
    expect(() => parse(input())).toThrow(InvalidApiInput);
  });
});

function without(value: Record<string, unknown>, key: string) {
  return Object.fromEntries(Object.entries(value).filter(([k]) => k !== key));
}
