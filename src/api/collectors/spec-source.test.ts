import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createFakeApi } from '../../../test/fake-api.js';
import { loadApiFixture, loadInvalidApiFixture, loadSourceConfigFixture } from '../../../test/fixtures.js';
import { type CollectorDeps, InvalidSpec, type Observation, type SpecObservation } from '../index.js';
import { createSpecSourceCollector } from './spec-source.js';

const SPEC_URL = 'https://api.orders.example.test/openapi.yaml';
const COLLECTED_AT = '2026-10-26T09:00:00.000Z';

const depsWith = (fetch: typeof globalThis.fetch, observations: readonly Observation[] = []): CollectorDeps => ({
  clock: () => new Date(COLLECTED_AT),
  fetch,
  probeKeys: new Map([['ORDERS_PROBE_KEY', 'fake-probe-key']]),
  observations,
});

const servingText = (text: string, status = 200): typeof fetch => () => Promise.resolve(new Response(text, { status }));

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

describe('createSpecSourceCollector', () => {
  it('appliesTo_specUrlSet_returnsTrue', async () => {
    expect(createSpecSourceCollector().appliesTo(await loadSourceConfigFixture('v1'))).toBe(true);
  });

  it.each([
    ['no spec section', { probeTag: 'self-maintaining-mcp' }],
    ['a spec section without url', { probeTag: 'self-maintaining-mcp', spec: {} }],
  ])('appliesTo_%s_returnsFalse', (_, config) => {
    expect(createSpecSourceCollector().appliesTo(config)).toBe(false);
  });

  it('collect_firstPoll_recordsSpecWithEtagAsRef', async () => {
    const api = await createFakeApi('v1');

    const observations = await createSpecSourceCollector().collect(await loadSourceConfigFixture('v1'), depsWith(api.fetch));

    expect(observations).toEqual([
      {
        kind: 'spec',
        collector: 'spec-source',
        collectedAt: COLLECTED_AT,
        origin: 'url',
        ref: expect.stringMatching(/^"[0-9a-f]{16}"$/),
        spec: await loadApiFixture('v1'),
      },
    ]);
  });

  it('collect_unchangedSpecOnNextRun_sendsIfNoneMatchAndRecordsNothing', async () => {
    const api = await createFakeApi('v1');
    const config = await loadSourceConfigFixture('v1');
    const first = await createSpecSourceCollector().collect(config, depsWith(api.fetch));
    const { ref } = first[0] as SpecObservation;

    const second = await createSpecSourceCollector().collect(config, depsWith(api.fetch, first));

    expect(second).toEqual([]);
    expect(api.requests.map((r) => r.headers.get('if-none-match'))).toEqual([null, ref]);
  });

  it('collect_anyPoll_sendsProbeTagAndNoApiKey', async () => {
    const api = await createFakeApi('v1');

    await createSpecSourceCollector().collect(await loadSourceConfigFixture('v1'), depsWith(api.fetch));

    expect(api.requests.map((r) => [r.method, r.url, r.headers.get('x-probe'), r.headers.get('x-api-key')])).toEqual([
      ['GET', SPEC_URL, 'self-maintaining-mcp', null],
    ]);
  });

  it('collect_lastRefFromCiObservation_isNotSentAsIfNoneMatch', async () => {
    const api = await createFakeApi('v1');
    const ci: Observation = { kind: 'spec', collector: 'spec-source', collectedAt: COLLECTED_AT, origin: 'ci', ref: '3f2c9a1', spec: 'openapi: 3.1.0\n' };

    await createSpecSourceCollector().collect(await loadSourceConfigFixture('v1'), depsWith(api.fetch, [ci]));

    expect(api.requests[0]?.headers.get('if-none-match')).toBeNull();
  });

  it('collect_noEtagAndUnchangedBody_recordsNothing', async () => {
    const text = await loadApiFixture('v1');
    const seen: Observation = { kind: 'spec', collector: 'spec-source', collectedAt: COLLECTED_AT, origin: 'url', ref: sha256(text), spec: text };

    const observations = await createSpecSourceCollector().collect(await loadSourceConfigFixture('v1'), depsWith(servingText(text), [seen]));

    expect(observations).toEqual([]);
  });

  it('collect_noEtagAndChangedBody_recordsSpecWithBodyHashAsRef', async () => {
    const text = await loadApiFixture('v1');
    const seen: Observation = { kind: 'spec', collector: 'spec-source', collectedAt: COLLECTED_AT, origin: 'url', ref: sha256('older'), spec: 'older' };

    const observations = await createSpecSourceCollector().collect(await loadSourceConfigFixture('v1'), depsWith(servingText(text), [seen]));

    expect(observations).toEqual([expect.objectContaining({ origin: 'url', ref: sha256(text), spec: text })]);
  });

  it('collect_servedSpecDoesNotLoad_throwsInvalidSpec', async () => {
    const text = await loadInvalidApiFixture('swagger-2');

    await expect(createSpecSourceCollector().collect(await loadSourceConfigFixture('v1'), depsWith(servingText(text)))).rejects.toThrow(InvalidSpec);
  });

  it('collect_serverError_throwsNamingTheStatus', async () => {
    await expect(
      createSpecSourceCollector().collect(await loadSourceConfigFixture('v1'), depsWith(servingText('', 500))),
    ).rejects.toThrow(/500/);
  });

  it('collect_networkError_rejects', async () => {
    const failing: typeof fetch = () => Promise.reject(new TypeError('fetch failed'));

    await expect(createSpecSourceCollector().collect(await loadSourceConfigFixture('v1'), depsWith(failing))).rejects.toThrow(TypeError);
  });

  it('collect_noSpecUrl_recordsNothingAndSendsNothing', async () => {
    const api = await createFakeApi('v1');

    expect(await createSpecSourceCollector().collect({ probeTag: 'self-maintaining-mcp' }, depsWith(api.fetch))).toEqual([]);
    expect(api.requests).toEqual([]);
  });
});
