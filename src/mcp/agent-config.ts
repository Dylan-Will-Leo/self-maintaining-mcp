import { z } from 'zod';

export const AgentConfigSchema = z
  .strictObject({
    openRouterApiKey: z.string().min(1),
    models: z.strictObject({ analyser: z.string().min(1) }).readonly(),
  })
  .readonly();

export type AgentConfig = z.infer<typeof AgentConfigSchema>;

export class InvalidAgentConfig extends Error {
  override readonly name = 'InvalidAgentConfig';

  constructor(readonly variable: string) {
    super(`${variable} is not set`);
  }
}

const requireVariable = (env: Record<string, string | undefined>, variable: string): string => {
  const value = env[variable];
  if (value === undefined || value === '') {
    throw new InvalidAgentConfig(variable);
  }
  return value;
};

export function loadAgentConfig(env: Record<string, string | undefined>): AgentConfig {
  return AgentConfigSchema.parse({
    openRouterApiKey: requireVariable(env, 'OPENROUTER_API_KEY'),
    models: { analyser: requireVariable(env, 'ADAPT_MODEL_ANALYSER') },
  });
}
