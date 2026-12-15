import { describe, expect, it } from 'vitest';
import { PipelineConfigSchema } from './index.js';

const VALID = {
  server: 'orders',
  repo: '../repos/orders-mcp',
  githubRepo: 'acme/orders-mcp',
  tools: { command: ['npx', 'tsx', 'src/stdio.ts'] },
  source: ['src/**/*.ts'],
};

describe('PipelineConfigSchema', () => {
  it('parse_minimalConfig_passesWithoutBudget', () => {
    expect(PipelineConfigSchema.parse(VALID)).toEqual(VALID);
  });

  it('parse_partialBudget_keepsGivenKeys', () => {
    expect(PipelineConfigSchema.parse({ ...VALID, budget: { maxCostUsd: 2.5 } }).budget).toEqual({ maxCostUsd: 2.5 });
  });

  it.each([
    ['an empty tools.command', { tools: { command: [] } }],
    ['an unknown key', { schedule: 'daily' }],
    ['a githubRepo without owner', { githubRepo: 'orders-mcp' }],
    ['a zero budget', { budget: { maxWorkItems: 0 } }],
    ['a fractional work item budget', { budget: { maxWorkItems: 1.5 } }],
    ['an unknown budget key', { budget: { maxTokens: 10 } }],
    ['an empty server', { server: '' }],
  ])('parse_%s_fails', (_case, change) => {
    expect(PipelineConfigSchema.safeParse({ ...VALID, ...change }).success).toBe(false);
  });
});
