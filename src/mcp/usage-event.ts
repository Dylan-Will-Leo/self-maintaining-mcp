import { z } from 'zod';
import { TimestampSchema } from '../shared/index.js';

export const CLIENT_NAME_MAX_CHARS = 200;

export const UsageEventSchema = z
  .strictObject({
    ts: TimestampSchema,
    userId: z.string().min(1),
    sessionId: z.string().min(1),
    tool: z.string().min(1),
    argsHash: z.string().regex(/^[0-9a-f]{64}$/),
    durationMs: z.number().nonnegative(),
    outcome: z.enum(['ok', 'error', 'denied']),
    errorCode: z.string().min(1).optional(),
    outputBytes: z.int().nonnegative(),
    outputFlags: z.array(z.string().min(1)).min(1).optional(),
    keyId: z.string().regex(/^[0-9a-f]{12}$/).optional(),
    clientName: z.string().min(1).max(CLIENT_NAME_MAX_CHARS).optional(),
  })
  .readonly();

export type UsageEvent = z.infer<typeof UsageEventSchema>;
