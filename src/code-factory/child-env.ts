import { DEFAULT_INHERITED_ENV_VARS, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';

// The worktree holds agent-written code, so every process started in it gets the SDK's safe defaults (PATH, HOME, ...)
// plus these, and never model keys or GITHUB_TOKEN.
export const CHILD_ENV = { NODE_ENV: 'test' } as const;

export const ALLOWED_CHILD_ENV: readonly string[] = [...DEFAULT_INHERITED_ENV_VARS, ...Object.keys(CHILD_ENV)];

export const childEnvironment = (): Readonly<Record<string, string>> => ({ ...getDefaultEnvironment(), ...CHILD_ENV });
