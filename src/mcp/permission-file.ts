import { z } from 'zod';
import { TimestampSchema } from './timestamp.js';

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
