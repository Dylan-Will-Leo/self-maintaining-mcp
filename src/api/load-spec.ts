import SwaggerParser from '@apidevtools/swagger-parser';
import type { OpenAPIV3, OpenAPIV3_1 } from 'openapi-types';
import { parse } from 'yaml';
import { type ApiSpec, type Operation, operationKey } from './api-spec.js';
import { HTTP_METHODS, type HttpMethod } from './http-method.js';
import { InvalidSpec } from './invalid-spec.js';

type OpenApiDocument = OpenAPIV3.Document | OpenAPIV3_1.Document;

const OPENAPI_VERSION = /^3\.([01])\.\d+$/;

const PARSER_OPTIONS: SwaggerParser.Options = {
  resolve: { external: false, file: false, http: false },
  dereference: { circular: true },
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isHttpMethod = (key: string): key is HttpMethod => (HTTP_METHODS as readonly string[]).includes(key);

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function parseText(text: string): Record<string, unknown> {
  let document: unknown;
  try {
    document = parse(text);
  } catch (error) {
    throw new InvalidSpec(`not YAML or JSON: ${messageOf(error)}`, { cause: error });
  }
  if (!isRecord(document)) throw new InvalidSpec('not YAML or JSON: the document is not an object');
  return document;
}

function openApiVersion(document: Record<string, unknown>): ApiSpec['openapi'] {
  const match = typeof document['openapi'] === 'string' ? OPENAPI_VERSION.exec(document['openapi']) : null;
  if (match === null) {
    throw new InvalidSpec(`not OpenAPI 3.0 or 3.1: openapi is ${JSON.stringify(document['openapi'] ?? null)}`);
  }
  return match[1] === '0' ? '3.0' : '3.1';
}

function findExternalRef(value: unknown, seen = new Set<unknown>()): string | undefined {
  if (typeof value !== 'object' || value === null || seen.has(value)) return undefined;
  seen.add(value);
  if (isRecord(value) && typeof value['$ref'] === 'string' && !value['$ref'].startsWith('#')) return value['$ref'];
  for (const child of Object.values(value)) {
    const ref = findExternalRef(child, seen);
    if (ref !== undefined) return ref;
  }
  return undefined;
}

async function dereference(document: Record<string, unknown>): Promise<OpenApiDocument> {
  try {
    return (await SwaggerParser.validate(document as unknown as OpenApiDocument, PARSER_OPTIONS)) as OpenApiDocument;
  } catch (error) {
    throw new InvalidSpec(messageOf(error), { cause: error });
  }
}

function listOperations(document: OpenApiDocument): Operation[] {
  return Object.entries(document.paths ?? {}).flatMap(([path, item]) =>
    Object.entries(item ?? {}).flatMap(([method, operation]) => {
      if (!isHttpMethod(method)) return [];
      const { operationId } = operation as { operationId?: string };
      return [{ key: operationKey(method, path), ...(operationId === undefined ? {} : { operationId }), method, path }];
    }),
  );
}

function refuseDuplicates(operations: readonly Operation[]): void {
  const firstDuplicate = (values: readonly string[]) => values.find((value, index) => values.indexOf(value) !== index);
  const operationId = firstDuplicate(operations.flatMap((operation) => operation.operationId ?? []));
  if (operationId !== undefined) throw new InvalidSpec(`duplicate operationId ${operationId}`);
  const key = firstDuplicate(operations.map((operation) => operation.key));
  if (key !== undefined) throw new InvalidSpec(`two operations have the operation key ${key}`);
}

export async function loadSpec(text: string): Promise<ApiSpec> {
  const parsed = parseText(text);
  const openapi = openApiVersion(parsed);
  const externalRef = findExternalRef(parsed);
  if (externalRef !== undefined) throw new InvalidSpec(`external $ref ${externalRef} is not allowed`);

  const document = await dereference(parsed);
  const operations = listOperations(document);
  refuseDuplicates(operations);
  return { title: document.info.title, version: document.info.version, openapi, document, operations };
}
