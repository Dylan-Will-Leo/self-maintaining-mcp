import { z } from 'zod';

const ModelIdSchema = z.string().min(1);

export const AgentConfigSchema = z
  .strictObject({
    openRouterApiKey: z.string().min(1),
    models: z
      .strictObject({
        analyser: ModelIdSchema,
        orchestrator: ModelIdSchema.optional(),
        coder: ModelIdSchema.optional(),
        tester: ModelIdSchema.optional(),
        reviewer: ModelIdSchema.optional(),
      })
      .readonly(),
  })
  .readonly();

export type AgentConfig = z.infer<typeof AgentConfigSchema>;

export type ModelRole = keyof AgentConfig['models'];

const OPTIONAL_ROLES = ['orchestrator', 'coder', 'tester', 'reviewer'] as const satisfies readonly ModelRole[];

export const modelVariable = (role: ModelRole): string => `ADAPT_MODEL_${role.toUpperCase()}`;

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
  const optionalModels = OPTIONAL_ROLES.flatMap((role) => {
    const model = env[modelVariable(role)];
    return model === undefined || model === '' ? [] : [[role, model] as const];
  });
  return AgentConfigSchema.parse({
    openRouterApiKey: requireVariable(env, 'OPENROUTER_API_KEY'),
    models: { analyser: requireVariable(env, modelVariable('analyser')), ...Object.fromEntries(optionalModels) },
  });
}
