import { z } from 'zod';

const ModelIdSchema = z.string().min(1);

const UsdPerMillionTokensSchema = z.number().nonnegative();

export const ModelPriceSchema = z.strictObject({ input: UsdPerMillionTokensSchema, output: UsdPerMillionTokensSchema }).readonly();

export type ModelPrice = z.infer<typeof ModelPriceSchema>;  // US$ per million tokens

const PricesSchema = z.record(ModelIdSchema, ModelPriceSchema).readonly();  // by model id

const PRICES_VARIABLE = 'ADAPT_MODEL_PRICES';

export const AgentConfigSchema = z
  .strictObject({
    openRouterApiKey: z.string().min(1),
    models: z
      .strictObject({
        analyser: ModelIdSchema,
        coder: ModelIdSchema.optional(),
        tester: ModelIdSchema.optional(),
        reviewer: ModelIdSchema.optional(),
        learner: ModelIdSchema.optional(),
        embedding: ModelIdSchema.optional(),  // for work history search, not a chat model
      })
      .readonly(),
    prices: PricesSchema,
    githubToken: z.string().min(1).optional(),
  })
  .readonly();

export type AgentConfig = z.infer<typeof AgentConfigSchema>;

export type ModelRole = Exclude<keyof AgentConfig['models'], 'embedding'>;

const OPTIONAL_MODELS = ['coder', 'tester', 'reviewer', 'learner', 'embedding'] as const satisfies readonly (keyof AgentConfig['models'])[];

export const modelVariable = (role: keyof AgentConfig['models']): string => `ADAPT_MODEL_${role.toUpperCase()}`;

export class InvalidAgentConfig extends Error {
  override readonly name = 'InvalidAgentConfig';

  constructor(
    readonly variable: string,
    detail = 'is not set',
  ) {
    super(`${variable} ${detail}`);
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
  const optionalModels = OPTIONAL_MODELS.flatMap((role) => {
    const model = env[modelVariable(role)];
    return model === undefined || model === '' ? [] : [[role, model] as const];
  });
  return AgentConfigSchema.parse({
    openRouterApiKey: requireVariable(env, 'OPENROUTER_API_KEY'),
    models: { analyser: requireVariable(env, modelVariable('analyser')), ...Object.fromEntries(optionalModels) },
    prices: parsePrices(env[PRICES_VARIABLE]),
    ...(env['GITHUB_TOKEN'] === undefined || env['GITHUB_TOKEN'] === '' ? {} : { githubToken: env['GITHUB_TOKEN'] }),
  });
}

// JSON keyed by model id, such as {"anthropic/claude-sonnet-5.5":{"input":3,"output":15}}.
function parsePrices(value: string | undefined): AgentConfig['prices'] {
  if (value === undefined || value === '') return {};
  let json: unknown;
  try {
    json = JSON.parse(value);
  } catch {
    throw new InvalidAgentConfig(PRICES_VARIABLE, 'is not JSON');
  }
  const parsed = PricesSchema.safeParse(json);
  if (!parsed.success) throw new InvalidAgentConfig(PRICES_VARIABLE, `is invalid: ${z.prettifyError(parsed.error).replaceAll('\n', ' ')}`);
  return parsed.data;
}

export function modelPrice(config: AgentConfig, role: ModelRole): ModelPrice {
  const model = config.models[role];
  if (model === undefined) throw new InvalidAgentConfig(modelVariable(role));
  const price = config.prices[model];
  if (price === undefined) throw new InvalidAgentConfig(PRICES_VARIABLE, `has no price for ${model}`);
  return price;
}
