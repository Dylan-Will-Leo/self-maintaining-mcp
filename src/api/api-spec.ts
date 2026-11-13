import type { OpenAPIV3, OpenAPIV3_1 } from 'openapi-types';
import type { HttpMethod } from './http-method.js';

export type Operation = {
  readonly key: string;
  readonly operationId?: string;
  readonly method: HttpMethod;
  readonly path: string;
};

export type ApiSpec = {
  readonly title: string;
  readonly version: string;
  readonly openapi: '3.0' | '3.1';
  readonly document: OpenAPIV3.Document | OpenAPIV3_1.Document;
  readonly operations: readonly Operation[];
};

const PATH_PARAMETER = /\{[^}]*\}/g;

export const operationKey = (method: HttpMethod, path: string): string =>
  `${method.toUpperCase()} ${path.replace(PATH_PARAMETER, '{}')}`;

// Config names an operation by operationId, else by operation key.
export const findOperation = (spec: ApiSpec, name: string): Operation | undefined =>
  spec.operations.find((o) => o.operationId === name) ?? spec.operations.find((o) => o.key === name);
