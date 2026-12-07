import { z } from 'zod';

// The other MCP servers this server's clients commonly load beside it, with their tool names. Names only, so the list is cheap to keep current.
export const NeighboursSchema = z
  .strictObject({
    servers: z.array(z.strictObject({ name: z.string().min(1), tools: z.array(z.string().min(1)).readonly() }).readonly()).readonly(),
  })
  .readonly();

export type Neighbours = z.infer<typeof NeighboursSchema>;
