import { z } from 'zod';
import { TimestampSchema } from '../shared/index.js';

const GrantSchema = z
  .strictObject({
    userId: z.string().min(1),
    scopes: z.array(z.string().min(1)).readonly(),
    expires: TimestampSchema.optional(),
  })
  .readonly();

export const PermissionFileSchema = z.strictObject({ grants: z.array(GrantSchema).readonly() }).readonly();

export type Grant = z.infer<typeof GrantSchema>;
export type PermissionFile = z.infer<typeof PermissionFileSchema>;

const TOOL_SCOPE_PREFIX = 'tools:';

export const WILDCARD_SCOPE = 'tools:*';

export const toolScope = (tool: string): string => `${TOOL_SCOPE_PREFIX}${tool}`;

export const scopedTool = (scope: string): string | undefined =>
  scope.startsWith(TOOL_SCOPE_PREFIX) && scope !== WILDCARD_SCOPE ? scope.slice(TOOL_SCOPE_PREFIX.length) : undefined;

export const grantCovers = (grant: Grant, tool: string): boolean =>
  grant.scopes.some((scope) => scope === WILDCARD_SCOPE || scope === toolScope(tool));

export const isGrantExpired = (grant: Grant, now: Date): boolean =>
  grant.expires !== undefined && Date.parse(grant.expires) <= now.getTime();
