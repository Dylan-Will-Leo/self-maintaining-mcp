import { z } from 'zod';

const ModelIdSchema = z.string().min(1);

const UsdPerMillionTokensSchema = z.number().nonnegative();

export const ModelPriceSchema = z.strictObject({ input: UsdPerMillionTokensSchema, output: UsdPerMillionTokensSchema }).readonly();

export type ModelPrice = z.infer<typeof ModelPriceSchema>;  // US$ per million tokens

const PricesSchema = z.record(ModelIdSchema, ModelPriceSchema).readonly();  // by model id

const PRICES_VARIABLE = 'ADAPT_MODEL_PRICES';

const PROVIDER_VARIABLE = 'ADAPT_MODEL_PROVIDER';

const ModelsSchema = z
  .strictObject({
    analyser: ModelIdSchema,
    coder: ModelIdSchema.optional(),
    tester: ModelIdSchema.optional(),
    reviewer: ModelIdSchema.optional(),
    learner: ModelIdSchema.optional(),
    embedding: ModelIdSchema.optional(),  // for work history search, not a chat model
  })
  .readonly();

const shared = { models: ModelsSchema, prices: PricesSchema, githubToken: z.string().min(1).optional() };

// openrouter: every model through OpenRouter. claude-code: each call runs a headless `claude -p` on this machine, with no key.
export const AgentConfigSchema = z.discriminatedUnion('provider', [
  z.strictObject({ provider: z.literal('openrouter'), openRouterApiKey: z.string().min(1), ...shared }).readonly(),
  z.strictObject({ provider: z.literal('claude-code'), childEnv: z.record(z.string(), z.string()).readonly(), ...shared }).readonly(),
]);

export type AgentConfig = z.infer<typeof AgentConfigSchema>;

export type ModelRole = Exclude<keyof AgentConfig['models'], 'embedding'>;

const OPTIONAL_MODELS = ['coder', 'tester', 'reviewer', 'learner', 'embedding'] as const satisfies readonly (keyof AgentConfig['models'])[];

const CHAT_ROLES = ['analyser', 'coder', 'tester', 'reviewer', 'learner'] as const satisfies readonly ModelRole[];

const CLAUDE_CODE_DEFAULT_MODEL = 'sonnet';

// The claude child needs PATH to start, and HOME and USER to find its login: on macOS USER names the Keychain entry.
// Nothing else of this process reaches it.
const CLAUDE_CODE_CHILD_ENV = ['PATH', 'HOME', 'USER'] as const;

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

const valueOf = (env: Record<string, string | undefined>, variable: string): string | undefined => (env[variable] === '' ? undefined : env[variable]);

const githubTokenOf = (env: Record<string, string | undefined>) => {
  const githubToken = valueOf(env, 'GITHUB_TOKEN');
  return githubToken === undefined ? {} : { githubToken };
};

export function loadAgentConfig(env: Record<string, string | undefined>): AgentConfig {
  const provider = valueOf(env, PROVIDER_VARIABLE) ?? 'openrouter';
  if (provider === 'claude-code') return loadClaudeCodeConfig(env);
  if (provider !== 'openrouter') throw new InvalidAgentConfig(PROVIDER_VARIABLE, `must be openrouter or claude-code, not "${provider}"`);
  const optionalModels = OPTIONAL_MODELS.flatMap((role) => {
    const model = env[modelVariable(role)];
    return model === undefined || model === '' ? [] : [[role, model] as const];
  });
  return AgentConfigSchema.parse({
    provider,
    openRouterApiKey: requireVariable(env, 'OPENROUTER_API_KEY'),
    models: { analyser: requireVariable(env, modelVariable('analyser')), ...Object.fromEntries(optionalModels) },
    prices: parsePrices(env[PRICES_VARIABLE]),
    ...githubTokenOf(env),
  });
}

function loadClaudeCodeConfig(env: Record<string, string | undefined>): AgentConfig {
  if (valueOf(env, modelVariable('embedding')) !== undefined) {
    throw new InvalidAgentConfig(modelVariable('embedding'), `is not supported with ${PROVIDER_VARIABLE}=claude-code: it has no embeddings`);
  }
  const childEnv = CLAUDE_CODE_CHILD_ENV.flatMap((name) => {
    const value = valueOf(env, name);
    return value === undefined ? [] : [[name, value] as const];
  });
  return AgentConfigSchema.parse({
    provider: 'claude-code',
    models: Object.fromEntries(CHAT_ROLES.map((role) => [role, valueOf(env, modelVariable(role)) ?? CLAUDE_CODE_DEFAULT_MODEL])),
    prices: parsePrices(env[PRICES_VARIABLE]),
    childEnv: Object.fromEntries(childEnv),
    ...githubTokenOf(env),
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

const FREE: ModelPrice = { input: 0, output: 0 };

export function modelPrice(config: AgentConfig, role: ModelRole): ModelPrice {
  const model = config.models[role];
  if (model === undefined) throw new InvalidAgentConfig(modelVariable(role));
  const price = config.prices[model];
  if (price === undefined && config.provider === 'claude-code') return FREE;  // the Claude plan pays, so the run budget's cost cap can't trip
  if (price === undefined) throw new InvalidAgentConfig(PRICES_VARIABLE, `has no price for ${model}`);
  return price;
}
