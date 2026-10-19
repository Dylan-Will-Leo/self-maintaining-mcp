import { ToolSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { TimestampSchema } from './timestamp.js';

export const ToolSnapshotSchema = z
  .strictObject({
    approvedAt: TimestampSchema,
    tools: z.array(ToolSchema).readonly(),
  })
  .readonly();

export type ToolSnapshot = z.infer<typeof ToolSnapshotSchema>;
