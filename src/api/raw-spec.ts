import type { ApiSpec, Operation } from './api-spec.js';
import { isRecord } from './canonical-json.js';

export type Raw = Record<string, unknown>;

export const escapePointer = (segment: string) => segment.replaceAll('~', '~0').replaceAll('/', '~1');

export const operationPointer = ({ path, method }: Operation) => `/paths/${escapePointer(path)}/${method}`;

export const rawPathItem = (spec: ApiSpec, { path }: Operation): Raw => {
  const item: unknown = (spec.document.paths ?? {})[path];
  return isRecord(item) ? item : {};
};

export const rawOperation = (spec: ApiSpec, operation: Operation): Raw => {
  const found = rawPathItem(spec, operation)[operation.method];
  return isRecord(found) ? found : {};
};
