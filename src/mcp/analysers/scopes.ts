import type { Grant } from '../permission-file.js';

const TOOL_SCOPE_PREFIX = 'tools:';

export const WILDCARD_SCOPE = 'tools:*';

export const toolScope = (tool: string): string => `${TOOL_SCOPE_PREFIX}${tool}`;

export const grantCovers = (grant: Grant, tool: string): boolean =>
  grant.scopes.some((scope) => scope === WILDCARD_SCOPE || scope === toolScope(tool));
