import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { type ApiSpec, loadSpec } from '../src/api/index.js';
import { loadApiFixture } from './fixtures.js';

const API_FIXTURES_DIR = fileURLToPath(new URL('../fixtures/api/', import.meta.url));

type Recorded = { status: number; body?: unknown };

async function readRecorded(fixture: string, operationId: string): Promise<Recorded> {
  const recorded: unknown = JSON.parse(await readFile(`${API_FIXTURES_DIR}${fixture}/responses/${operationId}.json`, 'utf8'));
  return recorded as Recorded;
}

function responseSchema(spec: ApiSpec, operationId: string, status: number): object | undefined {
  const operation = spec.operations.find((o) => o.operationId === operationId);
  if (operation === undefined) return undefined;
  const response = spec.document.paths?.[operation.path]?.[operation.method]?.responses[String(status)];
  return (response as { content?: Record<string, { schema?: object }> } | undefined)?.content?.['application/json']?.schema;
}

async function bodyErrors(fixture: string, operationId: string) {
  const spec = await loadSpec(await loadApiFixture(fixture));
  const { status, body } = await readRecorded(fixture, operationId);
  const schema = responseSchema(spec, operationId, status);
  if (schema === undefined) return [`${operationId}: status ${status} has no JSON schema in the spec`];
  const validate = new Ajv2020({ allErrors: true }).addKeyword('example').compile(schema);
  return validate(body) ? [] : (validate.errors ?? []).map((error) => `${operationId}: ${error.instancePath} ${error.message}`);
}

const listFiles = async (fixture: string) =>
  (await readdir(`${API_FIXTURES_DIR}${fixture}`, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => `${entry.parentPath.slice(`${API_FIXTURES_DIR}${fixture}`.length)}/${entry.name}`.replace(/\\/g, '/').replace(/^\//, ''))
    .sort();

describe('api fixtures', () => {
  it('recordedResponses_v1_matchTheirOperationsResponseSchema', async () => {
    const spec = await loadSpec(await loadApiFixture('v1'));
    const operationIds = spec.operations.flatMap((o) => o.operationId ?? []);

    const errors = (await Promise.all(operationIds.map((id) => bodyErrors('v1', id)))).flat();

    expect(operationIds).toHaveLength(4);
    expect(errors).toEqual([]);
  });

  it('recordedResponses_v1Drifted_getOrderLacksCustomer', async () => {
    expect(await bodyErrors('v1-drifted', 'getOrder')).toEqual(["getOrder:  must have required property 'customer'"]);
  });

  it('v1Drifted_comparedWithV1_differsOnlyInGetOrderResponse', async () => {
    const files = await listFiles('v1');
    const read = (fixture: string, file: string) => readFile(`${API_FIXTURES_DIR}${fixture}/${file}`, 'utf8');

    const changed = (
      await Promise.all(files.map(async (file) => ((await read('v1', file)) === (await read('v1-drifted', file)) ? [] : [file])))
    ).flat();

    expect(await listFiles('v1-drifted')).toEqual(files);
    expect(changed).toEqual(['responses/getOrder.json']);
  });
});
