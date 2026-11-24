import type { FixtureCase } from './fixture-check.js';

// One fixture work item per specialist. tester and reviewer take part in every case.
export const FIXTURE_CASES: readonly FixtureCase[] = [
  { fixture: 'loose-schema', report: 'loose-schema.json', logs: 'healthy', repo: { mcp: 'loose-schema', config: 'healthy' } },
  { fixture: 'slow-tool', report: 'slow-tool.json', logs: 'slow-tool', repo: { mcp: 'healthy', config: 'healthy' } },
  { fixture: 'wildcard-grant', report: 'wildcard-grant.json', logs: 'healthy', repo: { mcp: 'healthy', config: 'wildcard-grant' } },
  { fixture: 'leaked-secret', report: 'leaked-secret.json', logs: 'healthy', repo: { mcp: 'leaked-secret', config: 'healthy' } },
  { fixture: 'v2-removed-endpoint', report: 'api-v2-removed-endpoint.json', logs: 'healthy', repo: { mcp: 'healthy', config: 'healthy', api: 'v1' }, spec: 'v2-removed-endpoint' },
  { fixture: 'v2-added-endpoint', report: 'api-v2-added-endpoint.json', logs: 'healthy', repo: { mcp: 'healthy', config: 'healthy', api: 'v1' }, spec: 'v2-added-endpoint' },
];
