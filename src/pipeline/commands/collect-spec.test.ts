import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadApiFixture } from '../../../test/fixtures.js';
import { createJsonlObservationSink, parseObservationLog } from '../../api/index.js';
import { collectSpec, type CollectSpecDeps } from './collect-spec.js';

const API_FIXTURES_DIR = fileURLToPath(new URL('../../../fixtures/api/', import.meta.url));
const COLLECTED_AT = '2026-10-26T09:00:00.000Z';

describe('collectSpec', () => {
  let dir: string;
  let out: string;
  let errors: string[];

  const deps = (): CollectSpecDeps => ({
    clock: () => new Date(COLLECTED_AT),
    readFile: (path) => readFile(path, 'utf8'),
    createSink: createJsonlObservationSink,
    stderr: (line) => errors.push(line),
  });

  const readOut = async () => parseObservationLog(await readFile(out, 'utf8').catch(() => ''));

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'collect-spec-'));
    out = join(dir, 'observations.jsonl');
    errors = [];
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('collectSpec_validSpec_appendsOneSpecObservationAndExits0', async () => {
    const exitCode = await collectSpec(['--spec', `${API_FIXTURES_DIR}v1/openapi.yaml`, '--ref', '3f2c9a1', '--out', out], deps());

    expect(exitCode).toBe(0);
    expect(await readOut()).toEqual([
      { kind: 'spec', collector: 'spec-source', collectedAt: COLLECTED_AT, origin: 'ci', ref: '3f2c9a1', spec: await loadApiFixture('v1') },
    ]);
    expect(errors).toEqual([]);
  });

  it('collectSpec_existingLog_appendsAfterIt', async () => {
    const args = ['--spec', `${API_FIXTURES_DIR}v1/openapi.yaml`, '--ref', '3f2c9a1', '--out', out];
    await collectSpec(args, deps());

    await collectSpec(args.with(3, '9b8e7d6'), deps());

    expect((await readOut()).map((o) => (o.kind === 'spec' ? o.ref : undefined))).toEqual(['3f2c9a1', '9b8e7d6']);
  });

  it.each([
    ['not-yaml', /YAML or JSON/],
    ['swagger-2', /OpenAPI 3\.0 or 3\.1/],
    ['broken-ref', /#\/components\/schemas\/Order/],
    ['external-ref', /external \$ref/],
    ['duplicate-operation-id', /duplicate operationId getOrder/],
  ])('collectSpec_%s_exits1WithReasonAndAppendsNothing', async (name, reason) => {
    const exitCode = await collectSpec(['--spec', `${API_FIXTURES_DIR}invalid/${name}.yaml`, '--ref', '3f2c9a1', '--out', out], deps());

    expect(exitCode).toBe(1);
    expect(errors.join('\n')).toMatch(reason);
    expect(await readOut()).toEqual([]);
  });

  it('collectSpec_missingSpecFile_exits1NamingThePath', async () => {
    const missing = join(dir, 'missing.yaml');

    expect(await collectSpec(['--spec', missing, '--ref', '3f2c9a1', '--out', out], deps())).toBe(1);
    expect(errors.join('\n')).toContain(missing);
  });

  it('collectSpec_outCannotBeWritten_exits1NamingThePath', async () => {
    const unwritable = join(dir, 'missing-dir', 'observations.jsonl');

    expect(await collectSpec(['--spec', `${API_FIXTURES_DIR}v1/openapi.yaml`, '--ref', '3f2c9a1', '--out', unwritable], deps())).toBe(1);
    expect(errors.join('\n')).toContain(unwritable);
  });

  it.each([
    ['no arguments', []],
    ['a missing --ref', ['--spec', 'openapi.yaml', '--out', 'observations.jsonl']],
    ['an empty --ref', ['--spec', 'openapi.yaml', '--ref', '', '--out', 'observations.jsonl']],
    ['an unknown flag', ['--spec', 'openapi.yaml', '--ref', '3f2c9a1', '--out', 'o.jsonl', '--url', 'https://example.test']],
  ])('collectSpec_%s_exits2WithUsage', async (_, args) => {
    expect(await collectSpec(args, deps())).toBe(2);
    expect(errors.join('\n')).toMatch(/Usage: self-maintaining-mcp collect-spec --spec <path> --ref <sha> --out <observations\.jsonl>/);
  });
});
