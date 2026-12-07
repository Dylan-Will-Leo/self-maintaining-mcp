import type { ApiAnalyserName } from '../api/index.js';
import type { AnalyserName } from '../mcp/index.js';

export const SPECIALIST_NAMES = ['tool-design', 'tool-performance', 'access-control', 'security-hardening', 'api-compatibility', 'api-coverage'] as const;

export type SpecialistName = (typeof SPECIALIST_NAMES)[number];

export type Route = SpecialistName | 'needs-person';

// The orchestrator names its steps in traces and dead letters. It calls no model.
export type AgentName = 'orchestrator' | 'tester' | 'reviewer' | SpecialistName;

// The analysers of both reports: adapt reports from MCP, spec reports from API.
export type RoutedAnalyserName = AnalyserName | ApiAnalyserName;

export const ROUTES: Readonly<Record<RoutedAnalyserName, Route>> = {
  'tool-naming': 'tool-design',
  'tool-schema': 'tool-design',
  'tool-overlap': 'tool-design',
  'tool-shadowing': 'tool-design',
  'tool-confusion': 'tool-design',
  'context-footprint': 'tool-design',
  'unused-tools': 'tool-design',
  'missing-tools': 'tool-design',
  'chaining-patterns': 'tool-design',
  'tool-performance': 'tool-performance',
  'overused-tools': 'tool-performance',
  'expired-permissions': 'access-control',
  'dangerous-permissions': 'access-control',
  'unused-permissions': 'access-control',
  'api-keys': 'access-control',
  'middleware-audit': 'access-control',
  'transport-exposure': 'access-control',
  'mcp-oauth': 'access-control',
  'input-injection': 'security-hardening',
  'secret-exposure': 'security-hardening',
  'prompt-injection': 'security-hardening',
  'removed-operations': 'api-compatibility',
  'breaking-requests': 'api-compatibility',
  'breaking-responses': 'api-compatibility',
  'auth-changes': 'api-compatibility',
  'deprecated-operations': 'api-compatibility',
  'renamed-operations': 'api-compatibility',
  'changelog-review': 'api-compatibility',
  'spec-drift': 'api-compatibility',
  'deprecation-headers': 'api-compatibility',
  'new-operations': 'api-coverage',
  'new-fields': 'api-coverage',
  'undocumented-operations': 'api-coverage',
  // Rotating a key, or re-approving a changed tool, is a human decision.
  'usage-anomaly': 'needs-person',
  'rug-pull': 'needs-person',
};

export const isRoutedAnalyserName = (name: string): name is RoutedAnalyserName => Object.hasOwn(ROUTES, name);

export const isApiSpecialist = (specialist: SpecialistName): boolean => specialist === 'api-compatibility' || specialist === 'api-coverage';
