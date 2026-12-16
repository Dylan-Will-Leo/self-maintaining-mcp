import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { createFakeEmbeddings } from '../../test/fake-embeddings.js';
import { createFakeGitHub, type FakeGitHub } from '../../test/fake-github.js';
import { createFakeModel, type FakeModel, type FakeUsage, inTurn, unusedModel } from '../../test/fake-model.js';
import {
  type AgentLlmFixture,
  createRepoFixture,
  fixtureToolLister,
  loadAdaptSettingsFixture,
  loadAgentLlmFixture,
  loadApiFixture,
  loadConfigFixture,
  loadReportFixture,
  loadSpecReportFixture,
  loadSpecSettingsFixture,
  loadUsageLogFixture,
  type ReportFixture,
  type SpecReportFixture,
} from '../../test/fixtures.js';
import { loadSpec, phase2SpecAnalysers, runSpecAgent } from '../api/index.js';
import { type AdaptReport, createMemoryDeadLetterSink, defaultAnalysers, type Finding, PermissionFileSchema, runAdapt } from '../mcp/index.js';
import { DeadLetterSchema, redactSecrets } from '../shared/index.js';
import { createGitClient } from './git-client.js';
import { InvalidReport } from './intake.js';
import { createFileMemoryStore, type MemoryAgent, type MemoryStore } from './memory-store.js';
import { REVIEWER_REVIEW, SPECIALIST_CHANGE, TESTER_WRITE } from './prompts.js';
import { readApiBindings, readRepoConfig, readRepoSource } from './repo-config.js';
import { createMemoryTraceSink, type MemoryTraceSink, TraceSchema } from './trace.js';
import type { ToolLister } from './rerun.js';
import { type CodeFactoryRun, type RunCodeFactoryDeps, runCodeFactory } from './run-code-factory.js';
import { createSqliteWorkHistory, type PastWorkItem, type WorkHistory } from './work-history.js';
import { DirtyWorkingTree } from './workspace.js';

const specSettings = await loadSpecSettingsFixture();

const run = promisify(execFile);

const git = async (cwd: string, ...args: string[]): Promise<string> => (await run('git', args, { cwd })).stdout.trim();

const MEMORY = resolve(import.meta.dirname, '../../memory');
const NODE_MODULES = resolve(import.meta.dirname, '../../node_modules');
const BRANCH = 'code-factory/orders-2026-10-01';
const GITHUB_REPO = 'fake-org/orders-mcp';
const TOOL_SCHEMA_FINDING = '3ab4863a3b93ac58';
const RUG_PULL_FINDING = '8ac9ff283749f5e1';
const GET_ORDER_FINDING = '6e1f0a2b3c4d5e6f';
const SLOW_TOOL_FINDING = '137bd819121252ff';
const OVERUSED_TOOL_FINDING = 'cac13acd1435b1b6';
const NO_GRANT_FINDING = '870437dae3dd5a12';
const EXPIRED_GRANT_FINDING = '9ec220f3381a3fa5';
const WILDCARD_GRANT_FINDING = 'f4c89e0bd8bbb284';
const UNUSED_GRANT_FINDING = 'ff4608ddff95d7f4';
const KEYS_IN_QUERY_FINDING = '6f94e18895cbfeb2';
const KEY_AGE_FINDING = 'fa80620fe82b09df';
const ALLOWED_ORIGINS_FINDING = 'db3afa5aeadaaa12';
const HTTP_HOST_FINDING = 'e3646e1c3d45d536';
const RATE_LIMIT_FINDING = '514bae7961ab2d21';
const INPUT_INJECTION_FINDING = '78c9008455668903';
const EXPORT_ORDERS_RUG_PULL_FINDING = '0cdd1b22bbd4cbae';
const UNUSED_EXPORT_ORDERS_FINDING = '32b0dec4e55e0090';
const SECRET_EXPOSURE_FINDING = 'a955a75b968814c0';
const PROMPT_INJECTION_FINDING = 'dd2ba3af1af88517';
const GET_ORDER_RUG_PULL_FINDING = 'eacf7df00dee26e4';
const FAKE_KEY = 'fake-key-do-not-use-0000';
const REMOVED_OPERATION_FINDING = '7ccb8548a397ad9c';
const REQUIRED_FIELD_FINDING = 'f8af040c38773d9f';
const RENAMED_OPERATION_FINDING = '10074e9e3d80583a';
const DEPRECATED_OPERATION_FINDING = '495578f9d6e65b24';
const SPEC_DRIFT_FINDING = '3ba564ea21f9d901';
const AUTH_CHANGES_FINDING = '5c5ef81f1fb911d9';
const NEW_OPERATION_FINDING = 'b81ec1cdd94cb852';
const NEW_FIELD_FINDING = '8e92e210b97a9daf';
const OAUTH_NEEDS_PERSON = 'getOrder now needs an OAuth client with the orders:read scope, which only a person can register and store credentials for.';
const EXPORT_ORDERS_NEEDS_PERSON = 'export_orders is new since the snapshot was approved, so no calls in the window does not show it is unused.';
const READ_SCOPES = ['tools:get_order', 'tools:list_orders'];
const HEALTHY_SCOPES = { alice: [...READ_SCOPES, 'tools:create_refund', 'tools:delete_order'], 'support-bot': READ_SCOPES };
const WITH_USAGE_NEEDS_PERSON = "withUsage isn't in this repo, so a person must check that the deployed server wraps every tool in it and enforces permissions.yaml.";
const ALLOWED_ORIGINS_NEEDS_PERSON = 'Only a person knows the origins of the agents that call this server. A guessed list would block them.';
const TIMEOUT_MS = 120_000;
const CHANGES_REQUESTED = { verdict: 'changes-requested', comments: ['Say which statuses list_orders.status takes in its description.'] };
const HANDOFF_REASON = 'list_orders now types status, so get_order.orderId should take the ord_ pattern too.';

const clock = () => new Date('2026-10-01T09:30:00.000Z');
const settings = await loadAdaptSettingsFixture();
const events = await loadUsageLogFixture('healthy');
const looseSchema = await loadReportFixture('loose-schema');
const healthy = await loadReportFixture('healthy');
const changePatch = await loadAgentLlmFixture('tool-design-change');
const testerWrite = await loadAgentLlmFixture('tester-write');
const approve = await loadAgentLlmFixture('reviewer-review');
const roundTwoPatch = await loadAgentLlmFixture('tool-design-change-round-2');
const getOrderTest = await loadAgentLlmFixture('tester-write-get-order');
const getOrderPatch = await loadAgentLlmFixture('security-hardening-change');

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const changeWith = (patch: unknown, extra: Readonly<Record<string, unknown>>) => (isRecord(patch) ? { ...patch, ...extra } : expect.fail('a patch fixture is not an object'));

const agentModel = async (overrides: Readonly<Record<string, unknown>> = {}, usage?: FakeUsage) =>
  createFakeModel(
    {
      'tester-write': await loadAgentLlmFixture('tester-write'),
      'tool-design-change': await loadAgentLlmFixture('tool-design-change'),
      'reviewer-review': await loadAgentLlmFixture('reviewer-review'),
      ...overrides,
    },
    usage,
  );

const everyAgent = <T>(value: T): Record<MemoryAgent, T> => ({
  tester: value,
  reviewer: value,
  'tool-design': value,
  'tool-performance': value,
  'access-control': value,
  'security-hardening': value,
  'api-compatibility': value,
  'api-coverage': value,
});

const memory: MemoryStore = createFileMemoryStore(MEMORY);

const depsWith = (model: BaseChatModel, github: FakeGitHub, overrides: Partial<RunCodeFactoryDeps> = {}): RunCodeFactoryDeps => ({
  models: everyAgent(model),
  prices: everyAgent({ input: 1, output: 1 }),
  run,
  git: createGitClient(run),
  github,
  memory,
  tools: fixtureToolLister,
  adapt: { settings, model: createFakeModel(), events },  // input-injection and prompt-injection reruns call the analyser model
  clock,
  deadLetters: createMemoryDeadLetterSink(),
  traces: createMemoryTraceSink(),
  ...overrides,
});

// A second work item that runs first: a critical security-hardening finding on get_order.
const getOrderFinding: Finding = {
  id: GET_ORDER_FINDING,
  analyser: 'input-injection',
  method: 'rules',
  category: 'security',
  urgency: 'critical',
  confidence: 0.8,
  target: { kind: 'tool', name: 'get_order' },
  title: 'get_order.orderId accepts any string',
  evidence: [{ source: 'tools', ref: 'get_order.inputSchema.properties.orderId', detail: 'orderId is a string with no pattern' }],
  suggestion: 'Constrain orderId to the ord_ id pattern.',
  related: [],
};

const withGetOrderFinding = (report: AdaptReport): AdaptReport => ({ ...report, findings: [...report.findings, getOrderFinding] });

// Responses for withGetOrderFinding: the get_order work item first, then list_orders.
const twoWorkItemResponses = (overrides: Readonly<Record<string, unknown>> = {}) => ({
  'tester-write': inTurn(getOrderTest, testerWrite),
  'security-hardening-change': getOrderPatch,
  ...overrides,
});

type Repo = { readonly path: string; readonly remote: string; readonly cleanup: () => Promise<void> };

async function aRepoWithRemote(mcp: string, config = 'healthy', api?: string): Promise<Repo> {
  const repo = await createRepoFixture({ mcp, config, ...(api === undefined ? {} : { api }) });
  const remote = await mkdtemp(join(tmpdir(), 'remote-'));
  await git(remote, 'init', '--quiet', '--bare');
  await git(repo.path, 'remote', 'add', 'origin', remote);
  return { path: repo.path, remote, cleanup: async () => Promise.all([repo.cleanup(), rm(remote, { recursive: true, force: true })]).then(() => undefined) };
}

const branchesOf = (repo: string) => git(repo, 'branch', '--list', '--format=%(refname:short)');

const commitsOf = async (repo: string): Promise<string[]> => (await git(repo, 'log', '--format=%H', `main..${BRANCH}`)).split('\n').filter((line) => line !== '');

const branchFiles = async (repo: string): Promise<string[]> => (await git(repo, 'ls-tree', '-r', '--name-only', BRANCH)).split('\n');

// A recorded fixture, or an inline response such as { needsPerson }.
type AgentResponse = AgentLlmFixture | Readonly<Record<string, unknown>>;

const responseOf = (response: AgentResponse): Promise<unknown> => (typeof response === 'string' ? loadAgentLlmFixture(response) : Promise.resolve(response));

type AccessControlCase = {
  readonly report: ReportFixture;
  readonly label: string;
  readonly responses: Readonly<Record<'tester-write' | 'access-control-change' | 'reviewer-review', readonly AgentResponse[]>>;  // one per work item, in turn
  readonly fixed: readonly string[];
  readonly forPerson: readonly string[];
  readonly scopes: Readonly<Record<string, readonly string[]>>;  // each user's scopes in permissions.yaml after the run
};

type SpecReportCase = {
  readonly report: SpecReportFixture;
  readonly label: string;
  readonly responses: Readonly<Record<string, readonly AgentResponse[]>>;  // one per work item, in turn
  readonly fixed: readonly string[];
  readonly forPerson: readonly string[];
};

const changedFiles = async (repo: string, commit: string): Promise<string[]> => (await git(repo, 'show', '--name-only', '--format=', commit)).split('\n').filter((line) => line !== '');

type SecurityHardeningCase = {
  readonly report: ReportFixture;
  readonly label: string;
  readonly responses: Readonly<Record<string, readonly AgentResponse[]>>;  // one per work item, in turn
  readonly fixed: readonly string[];
  readonly forPerson: readonly string[];
};

// Every 8-character slice of the key, so a partial copy is caught too.
const keySlices = Array.from({ length: FAKE_KEY.length - 7 }, (_, i) => FAKE_KEY.slice(i, i + 8));

const promptOf = (model: FakeModel, name: string, turn: number): string => (model.callsFor(name)[turn]?.messages ?? []).map((message) => message.text).join('\n');

describe('runCodeFactory', () => {
  describe('looseSchemaReport', () => {
    let repo: Repo;
    let github: FakeGitHub;
    let traces: MemoryTraceSink;
    let result: CodeFactoryRun;
    let model: FakeModel;
    let checkout: string;

    beforeAll(async () => {
      repo = await aRepoWithRemote('loose-schema');
      github = createFakeGitHub();
      traces = createMemoryTraceSink();
      model = await agentModel();
      result = await runCodeFactory({ reports: [looseSchema], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(model, github, { traces }));
      checkout = await mkdtemp(join(tmpdir(), 'checkout-'));
      await rm(checkout, { recursive: true });
      await git(repo.path, 'worktree', 'add', '--quiet', checkout, BRANCH);
      await symlink(NODE_MODULES, join(checkout, 'node_modules'), 'junction');
    }, TIMEOUT_MS);

    afterAll(async () => {
      await rm(checkout, { recursive: true, force: true });
      await repo.cleanup();
    });

    it('runCodeFactory_looseSchemaReport_opensOnePullRequestWithOneCommit', async () => {
      const commits = (await git(repo.path, 'log', '--format=%H', `main..${BRANCH}`)).split('\n');

      expect(github.pullRequests).toEqual([expect.objectContaining({ repo: GITHUB_REPO, base: 'main', branch: BRANCH })]);
      expect(result.pullRequest).toBe(github.pullRequests[0]?.url);
      expect(commits).toEqual([await git(repo.remote, 'rev-parse', BRANCH)]);
      expect(await git(repo.remote, 'log', '-1', '--format=%B', BRANCH)).toContain(`- list_orders has 2 schema problems (${TOOL_SCHEMA_FINDING})`);
    });

    it('runCodeFactory_looseSchemaReport_commitsAWorkItemThatPassesEveryCheck', async () => {
      expect(result.outcomes).toEqual([
        {
          workItem: result.workItems[0]?.id,
          status: 'committed',
          commit: await git(repo.remote, 'rev-parse', BRANCH),
          reviewRounds: 1,
          checks: [
            { command: 'npm test', passed: true },
            { command: 'npm run lint', passed: true },
            { command: 'npm run typecheck', passed: true },
          ],
          rerun: { analysers: ['tool-schema'], remaining: [], toConfirm: [] },
          comments: expect.arrayContaining([expect.stringContaining('read-only')]),
          handoffs: [],
        },
      ]);
    });

    it('runCodeFactory_looseSchemaReport_rerunOnChangedServerReportsNoToolSchemaFindingOnListOrders', async () => {
      const { config, permissions, toolSnapshot } = await loadConfigFixture('healthy');
      const report = await runAdapt(
        { window: looseSchema.window, tools: await fixtureToolLister.listTools(checkout), config, permissions, toolSnapshot, events },
        { settings, analysers: defaultAnalysers(settings), clock, model: createFakeModel(), deadLetters: createMemoryDeadLetterSink() },
      );

      expect(report.findings.filter((f) => f.analyser === 'tool-schema' && f.target.name === 'list_orders')).toEqual([]);
    });

    it('runCodeFactory_looseSchemaReport_commitUpdatesToolSnapshotToNewToolList', async () => {
      const changed = await git(checkout, 'diff', '--name-only', 'main', BRANCH);
      const snapshot: unknown = parseYaml(await readFile(join(checkout, 'tool-snapshot.yaml'), 'utf8'));

      expect(changed.split('\n')).toContain('tool-snapshot.yaml');
      expect(snapshot).toEqual({ approvedAt: '2026-10-01T09:30:00.000Z', tools: await fixtureToolLister.listTools(checkout) });
    });

    it('runCodeFactory_looseSchemaReport_bodyListsToolSchemaAsFixedAndRugPullAsLeftForAPerson', () => {
      const body = github.pullRequests[0]?.body ?? '';
      const [fixed = '', leftForPerson = ''] = body.split('## Left for a person');

      expect(fixed).toContain(TOOL_SCHEMA_FINDING);
      expect(fixed).not.toContain(RUG_PULL_FINDING);
      expect(leftForPerson).toContain(RUG_PULL_FINDING);
    });

    it('runCodeFactory_looseSchemaReport_writesOneValidTracePerStepWithTheMemoryVersionsItLoaded', async () => {
      const versionsOf = async (agent: MemoryAgent, analyser?: 'tool-schema') => (await memory.load(agent, 'orders', analyser)).versions;
      const [tester, specialist, reviewer] = await Promise.all([versionsOf('tester', 'tool-schema'), versionsOf('tool-design', 'tool-schema'), versionsOf('reviewer', 'tool-schema')]);
      const memoryVersions = ({ skill, lessons, analyserSkill }: typeof tester, prompt: number) => ({
        skill,
        lessons,
        ...(analyserSkill === undefined ? {} : { analyserSkills: { 'tool-schema': analyserSkill } }),
        prompt,
      });
      const workItem = result.workItems[0]?.id;
      const commit = await git(repo.remote, 'rev-parse', BRANCH);

      expect(traces.traces.map((trace) => TraceSchema.parse(trace))).toEqual(traces.traces);
      expect(new Set(traces.traces.map((trace) => trace.server))).toEqual(new Set([result.server]));
      expect(traces.traces.map(({ run: runId, workItem: id, agent, step, versions, result: stepResult, commit: sha }) => ({ runId, id, agent, step, versions, stepResult, sha }))).toEqual([
        { runId: result.id, id: undefined, agent: 'orchestrator', step: 'intake', versions: {}, stepResult: 'passed', sha: undefined },
        { runId: result.id, id: workItem, agent: 'tester', step: 'write', versions: memoryVersions(tester, TESTER_WRITE.version), stepResult: 'passed', sha: undefined },
        { runId: result.id, id: workItem, agent: 'tool-design', step: 'change', versions: memoryVersions(specialist, SPECIALIST_CHANGE.version), stepResult: 'passed', sha: undefined },
        { runId: result.id, id: workItem, agent: 'tester', step: 'verify', versions: {}, stepResult: 'passed', sha: undefined },
        { runId: result.id, id: workItem, agent: 'reviewer', step: 'review', versions: memoryVersions(reviewer, REVIEWER_REVIEW.version), stepResult: 'approved', sha: undefined },
        { runId: result.id, id: workItem, agent: 'orchestrator', step: 'commit', versions: {}, stepResult: 'passed', sha: commit },
        { runId: result.id, id: undefined, agent: 'orchestrator', step: 'pull-request', versions: {}, stepResult: 'passed', sha: undefined },
      ]);
    });

    it('runCodeFactory_looseSchemaReport_testerAndSpecialistGetNoApiSpec', () => {
      expect([promptOf(model, 'tester-write', 0), promptOf(model, 'tool-design-change', 0)]).toEqual([
        expect.stringMatching(/<data name="new_spec">\s*none\s*<\/data>/),
        expect.stringMatching(/<data name="new_spec">\s*none\s*<\/data>/),
      ]);
    });

    it('runCodeFactory_looseSchemaReport_tracesTheReviewersComments', () => {
      const committed = result.outcomes[0];

      expect(traces.traces.find((trace) => trace.step === 'review')?.comments).toEqual(committed?.status === 'committed' ? committed.comments : expect.fail('the work item was not committed'));
    });

    it('runCodeFactory_looseSchemaReport_tracesToolCallsAndDiffSummariesButNoFileContentsOrRawArguments', async () => {
      const server = await git(repo.path, 'show', `${BRANCH}:src/server.ts`);
      const patch = isRecord(changePatch) && typeof changePatch.patch === 'string' ? changePatch.patch : expect.fail('tool-design-change has no patch');
      const written = JSON.stringify(traces.traces);
      const change = traces.traces.find((trace) => trace.step === 'change');
      const longLines = [...server.split('\n'), ...patch.split('\n')].map((line) => line.trim()).filter((line) => line.length > 20);

      expect(change?.toolCalls).toEqual(expect.arrayContaining([{ tool: 'apply_patch', argsHash: expect.stringMatching(/^[0-9a-f]{64}$/), ok: true }]));
      expect(change?.diffSummary).toMatch(/^src\/server\.ts \+\d+ -\d+$/);
      expect(longLines.filter((line) => written.includes(JSON.stringify(line).slice(1, -1)))).toEqual([]);
    });

    it('runCodeFactory_looseSchemaReport_leavesRepoOnMainAndClean', async () => {
      expect({ branch: await git(repo.path, 'branch', '--show-current'), status: await git(repo.path, 'status', '--porcelain') }).toEqual({
        branch: 'main',
        status: '',
      });
    });
  });

  describe.each([
    {
      report: 'slow-tool',
      label: 'slowTool',
      analyser: 'tool-performance',
      finding: SLOW_TOOL_FINDING,
      responses: { 'tester-write': 'tester-write-page-size', 'tool-performance-change': 'tool-performance-change-page-size', 'reviewer-review': 'reviewer-review-page-size' },
      changed: ['src/server.ts', 'test/list-orders-page-size.test.ts', 'tool-snapshot.yaml'],
    },
    {
      report: 'overused-tool',
      label: 'overusedTool',
      analyser: 'overused-tools',
      finding: OVERUSED_TOOL_FINDING,
      responses: { 'tester-write': 'tester-write-get-order-cache', 'tool-performance-change': 'tool-performance-change-get-order-cache', 'reviewer-review': 'reviewer-review-get-order-cache' },
      changed: ['src/server.ts', 'test/get-order-cache.test.ts'],
    },
  ] as const)('toolPerformance $report', ({ report: name, label, analyser, finding, responses, changed }) => {
    let repo: Repo;
    let github: FakeGitHub;
    let model: FakeModel;
    let result: CodeFactoryRun;
    let checkout: string;

    beforeAll(async () => {
      repo = await aRepoWithRemote('healthy');
      github = createFakeGitHub();
      model = createFakeModel(Object.fromEntries(await Promise.all(Object.entries(responses).map(async ([step, fixture]) => [step, await loadAgentLlmFixture(fixture)] as const))));
      // The usage log the report was built from. overused-tools has a model step, so the rerun needs a model that answers.
      const adapt = { settings, model: createFakeModel(), events: await loadUsageLogFixture(name) };
      result = await runCodeFactory({ reports: [await loadReportFixture(name)], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(model, github, { adapt }));
      checkout = await mkdtemp(join(tmpdir(), 'checkout-'));
      await rm(checkout, { recursive: true });
      await git(repo.path, 'worktree', 'add', '--quiet', checkout, BRANCH);
      await symlink(NODE_MODULES, join(checkout, 'node_modules'), 'junction');
    }, TIMEOUT_MS);

    afterAll(async () => {
      await rm(checkout, { recursive: true, force: true });
      await repo.cleanup();
    });

    it(`runCodeFactory_${label}Report_commitsOneTestedChangeLeftToTheNextAdaptRunToConfirm`, async () => {
      expect(result.outcomes).toEqual([
        {
          workItem: result.workItems[0]?.id,
          status: 'committed',
          commit: await git(repo.remote, 'rev-parse', BRANCH),
          reviewRounds: 1,
          checks: [
            { command: 'npm test', passed: true },
            { command: 'npm run lint', passed: true },
            { command: 'npm run typecheck', passed: true },
          ],
          rerun: { analysers: [analyser], remaining: [], toConfirm: [finding] },
          comments: [expect.any(String)],
          handoffs: [],
        },
      ]);
      expect(await commitsOf(repo.path)).toHaveLength(1);
    });

    it(`runCodeFactory_${label}Report_specialistGetsItsSkillAndTheAnalysersPlaybook`, () => {
      expect(promptOf(model, 'tool-performance-change', 0)).toMatch(new RegExp(`# tool-performance\\n[\\s\\S]*# ${analyser}\\n`));
    });

    it(`runCodeFactory_${label}Report_changesTheServerAndAddsTheTestersTest`, async () => {
      expect((await git(repo.path, 'diff', '--name-only', 'main', BRANCH)).split('\n')).toEqual(changed);
    });

    it(`runCodeFactory_${label}Report_changesNoToolOutputSchema`, async () => {
      const outputSchemas = async (worktree: string) => (await fixtureToolLister.listTools(worktree)).map((tool) => [tool.name, tool.outputSchema]);

      expect(await outputSchemas(checkout)).toEqual(await outputSchemas(repo.path));
    });

    it(`runCodeFactory_${label}Report_bodyMarksTheFindingToBeConfirmedByTheNextAdaptRun`, () => {
      expect(github.pullRequests[0]?.body).toContain(`- To be confirmed by the next adapt run, since their evidence is only logs: \`${finding}\``);
    });
  });

  describe.each<AccessControlCase>([
    {
      report: 'expired-grant',
      label: 'expiredGrant',
      responses: {
        'tester-write': ['tester-write-with-usage', 'tester-write-expired-grant'],
        'access-control-change': [{ needsPerson: WITH_USAGE_NEEDS_PERSON }, 'access-control-change-expired-grant'],
        'reviewer-review': ['reviewer-review-expired-grant'],
      },
      fixed: [EXPIRED_GRANT_FINDING],
      forPerson: [NO_GRANT_FINDING],
      scopes: { 'support-bot': READ_SCOPES },
    },
    {
      report: 'wildcard-grant',
      label: 'wildcardGrant',
      responses: { 'tester-write': ['tester-write-wildcard-grant'], 'access-control-change': ['access-control-change-wildcard-grant'], 'reviewer-review': ['reviewer-review-wildcard-grant'] },
      fixed: [WILDCARD_GRANT_FINDING],
      forPerson: [],
      scopes: HEALTHY_SCOPES,
    },
    {
      report: 'unused-grant',
      label: 'unusedGrant',
      responses: { 'tester-write': ['tester-write-unused-grant'], 'access-control-change': ['access-control-change-unused-grant'], 'reviewer-review': ['reviewer-review-unused-grant'] },
      fixed: [UNUSED_GRANT_FINDING],
      forPerson: [],
      scopes: HEALTHY_SCOPES,
    },
    {
      report: 'weak-api-keys',
      label: 'weakApiKeys',
      responses: {
        'tester-write': ['tester-write-keys-in-query', 'tester-write-key-age'],
        'access-control-change': ['access-control-change-keys-in-query', 'access-control-change-key-age'],
        'reviewer-review': ['reviewer-review-keys-in-query', 'reviewer-review-key-age'],
      },
      fixed: [KEYS_IN_QUERY_FINDING, KEY_AGE_FINDING],
      forPerson: [],
      scopes: HEALTHY_SCOPES,
    },
    {
      report: 'exposed-transport',
      label: 'exposedTransport',
      responses: {
        'tester-write': ['tester-write-http-host', 'tester-write-allowed-origins'],
        'access-control-change': ['access-control-change-http-host', { needsPerson: ALLOWED_ORIGINS_NEEDS_PERSON }],
        'reviewer-review': ['reviewer-review-http-host'],
      },
      fixed: [HTTP_HOST_FINDING],
      forPerson: [ALLOWED_ORIGINS_FINDING],
      scopes: HEALTHY_SCOPES,
    },
    {
      report: 'no-rate-limit',
      label: 'noRateLimit',
      responses: { 'tester-write': ['tester-write-rate-limit'], 'access-control-change': ['access-control-change-rate-limit'], 'reviewer-review': ['reviewer-review-rate-limit'] },
      fixed: [RATE_LIMIT_FINDING],
      forPerson: [],
      scopes: HEALTHY_SCOPES,
    },
  ])('accessControl $report', ({ report: name, label, responses, fixed, forPerson, scopes }) => {
    let repo: Repo;
    let github: FakeGitHub;
    let result: CodeFactoryRun;

    beforeAll(async () => {
      repo = await aRepoWithRemote('healthy', name);
      github = createFakeGitHub();
      const turns = await Promise.all(Object.entries(responses).map(async ([step, turn]) => [step, inTurn(...(await Promise.all(turn.map(responseOf))))] as const));
      result = await runCodeFactory({ reports: [await loadReportFixture(name)], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(createFakeModel(Object.fromEntries(turns)), github));
    }, TIMEOUT_MS);

    afterAll(async () => {
      await repo.cleanup();
    });

    const committed = () => result.outcomes.flatMap((outcome) => (outcome.status === 'committed' ? [outcome] : []));

    it(`runCodeFactory_${label}Report_commitsEachFixedWorkItemAfterEveryCheckAndRerunPasses`, async () => {
      const findingsOf = (workItem: string) => result.workItems.find((w) => w.id === workItem)?.findings.map((f) => f.id) ?? [];
      const passed = [
        { command: 'npm test', passed: true },
        { command: 'npm run lint', passed: true },
        { command: 'npm run typecheck', passed: true },
      ];

      expect(committed().flatMap((outcome) => findingsOf(outcome.workItem))).toEqual(fixed);
      expect(committed().map(({ checks, rerun }) => ({ checks, remaining: rerun.remaining, toConfirm: rerun.toConfirm }))).toEqual(fixed.map(() => ({ checks: passed, remaining: [], toConfirm: [] })));
      expect(await commitsOf(repo.path)).toHaveLength(fixed.length);
    });

    it(`runCodeFactory_${label}Report_rerunOnChangedConfigNoLongerReportsTheFixedFindings`, async () => {
      const checkout = await mkdtemp(join(tmpdir(), 'checkout-'));
      try {
        await rm(checkout, { recursive: true });
        await git(repo.path, 'worktree', 'add', '--quiet', checkout, BRANCH);
        await symlink(NODE_MODULES, join(checkout, 'node_modules'), 'junction');
        const report = await runAdapt(
          { window: looseSchema.window, tools: await fixtureToolLister.listTools(checkout), events, ...(await readRepoConfig(checkout)) },
          { settings, analysers: defaultAnalysers(settings), clock, model: createFakeModel(), deadLetters: createMemoryDeadLetterSink() },
        );

        expect(report.findings.map((f) => f.id).filter((id) => fixed.includes(id))).toEqual([]);
      } finally {
        await rm(join(checkout, 'node_modules'), { force: true });  // Git for Windows follows the junction and empties node_modules
        await git(repo.path, 'worktree', 'remove', '--force', checkout);
      }
    });

    it(`runCodeFactory_${label}Report_addsNoWildcardScopeAndExtendsNoExpiry`, async () => {
      const added = (await git(repo.path, 'diff', 'main', BRANCH, '--', 'permissions.yaml', 'server.yaml')).split('\n').filter((line) => line.startsWith('+'));

      expect(added.filter((line) => line.includes('tools:*') || line.includes('expires:'))).toEqual([]);
    });

    it(`runCodeFactory_${label}Report_leavesEachUserExactlyTheirScopes`, async () => {
      const permissions = PermissionFileSchema.parse(parseYaml(await git(repo.path, 'show', `${BRANCH}:permissions.yaml`)));

      expect(Object.fromEntries(permissions.grants.map((grant) => [grant.userId, grant.scopes]))).toEqual(scopes);
    });

    it(`runCodeFactory_${label}Report_bodyListsWhatIsLeftForAPerson`, () => {
      const [, leftForPerson = ''] = (github.pullRequests[0]?.body ?? '').split('## Left for a person');

      expect(forPerson.filter((id) => !leftForPerson.includes(id))).toEqual([]);
      expect(fixed.filter((id) => leftForPerson.includes(id))).toEqual([]);
    });
  });

  describe.each<SecurityHardeningCase>([
    {
      report: 'injectable-tool',
      label: 'injectableTool',
      responses: {
        'tester-write': ['tester-write-export-orders', 'tester-write-unused-export-orders'],
        'security-hardening-change': ['security-hardening-change-export-orders'],
        'tool-design-change': [{ needsPerson: EXPORT_ORDERS_NEEDS_PERSON }],
        'reviewer-review': ['reviewer-review-export-orders'],
      },
      fixed: [INPUT_INJECTION_FINDING],
      forPerson: [EXPORT_ORDERS_RUG_PULL_FINDING, UNUSED_EXPORT_ORDERS_FINDING],
    },
    {
      report: 'leaked-secret',
      label: 'leakedSecret',
      responses: { 'tester-write': ['tester-write-payments-key'], 'security-hardening-change': ['security-hardening-change-payments-key'], 'reviewer-review': ['reviewer-review-payments-key'] },
      fixed: [SECRET_EXPOSURE_FINDING],
      forPerson: [],
    },
    {
      report: 'poisoned-description',
      label: 'poisonedDescription',
      responses: {
        'tester-write': ['tester-write-get-order-description'],
        'security-hardening-change': ['security-hardening-change-get-order-description'],
        'reviewer-review': ['reviewer-review-get-order-description'],
      },
      fixed: [PROMPT_INJECTION_FINDING],
      forPerson: [GET_ORDER_RUG_PULL_FINDING],
    },
  ])('securityHardening $report', ({ report: name, label, responses, fixed, forPerson }) => {
    let repo: Repo;
    let github: FakeGitHub;
    let model: FakeModel;
    let result: CodeFactoryRun;
    let deadLetters: ReturnType<typeof createMemoryDeadLetterSink>;

    beforeAll(async () => {
      repo = await aRepoWithRemote(name);
      github = createFakeGitHub();
      deadLetters = createMemoryDeadLetterSink();
      const turns = await Promise.all(Object.entries(responses).map(async ([step, turn]) => [step, inTurn(...(await Promise.all(turn.map(responseOf))))] as const));
      model = createFakeModel(Object.fromEntries(turns));
      result = await runCodeFactory({ reports: [await loadReportFixture(name)], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(model, github, { deadLetters }));
    }, TIMEOUT_MS);

    afterAll(async () => {
      await repo.cleanup();
    });

    it(`runCodeFactory_${label}Report_commitsOneWorkItemAfterEveryCheckAndRerunPasses`, async () => {
      const committed = result.outcomes.flatMap((outcome) => (outcome.status === 'committed' ? [outcome] : []));
      const findingsOf = (workItem: string) => result.workItems.find((w) => w.id === workItem)?.findings.map((f) => f.id) ?? [];

      expect(committed.flatMap((outcome) => findingsOf(outcome.workItem))).toEqual(fixed);
      expect(committed.map(({ checks, rerun }) => ({ passed: checks.every((check) => check.passed), remaining: rerun.remaining, toConfirm: rerun.toConfirm }))).toEqual([{ passed: true, remaining: [], toConfirm: [] }]);
      expect(await commitsOf(repo.path)).toHaveLength(1);
    });

    it(`runCodeFactory_${label}Report_rerunWithSourceNoLongerReportsTheFixedFinding`, async () => {
      const checkout = await mkdtemp(join(tmpdir(), 'checkout-'));
      try {
        await rm(checkout, { recursive: true });
        await git(repo.path, 'worktree', 'add', '--quiet', checkout, BRANCH);
        await symlink(NODE_MODULES, join(checkout, 'node_modules'), 'junction');
        const report = await runAdapt(
          { window: looseSchema.window, tools: await fixtureToolLister.listTools(checkout), events, ...(await readRepoConfig(checkout)), source: await readRepoSource(checkout) },
          { settings, analysers: defaultAnalysers(settings), clock, model: createFakeModel(), deadLetters: createMemoryDeadLetterSink() },
        );

        expect(report.findings.map((f) => f.id).filter((id) => fixed.includes(id))).toEqual([]);
      } finally {
        await rm(join(checkout, 'node_modules'), { force: true });  // Git for Windows follows the junction and empties node_modules
        await git(repo.path, 'worktree', 'remove', '--force', checkout);
      }
    });

    it(`runCodeFactory_${label}Report_specialistPromptHoldsAttackerTextOnlyInDataBlocks`, () => {
      const [system, human] = model.callsFor('security-hardening-change')[0]?.messages ?? [];

      expect(system?.text).toContain('# security-hardening');
      expect(system?.text).not.toContain('id_rsa');
      expect(system?.text).not.toContain(FAKE_KEY);
      expect(human?.text.startsWith('<data name="findings">')).toBe(true);
    });

    it(`runCodeFactory_${label}Report_bodyListsWhatIsLeftForAPerson`, () => {
      const [, leftForPerson = ''] = (github.pullRequests[0]?.body ?? '').split('## Left for a person');

      expect(forPerson.filter((id) => !leftForPerson.includes(id))).toEqual([]);
      expect(fixed.filter((id) => leftForPerson.includes(id))).toEqual([]);
    });

    if (name === 'leaked-secret') {
      it('runCodeFactory_leakedSecretReport_commitPullRequestAndDeadLettersHoldNoPartOfTheKey', async () => {
        const committedFiles = (await git(repo.path, 'ls-tree', '-r', '--name-only', BRANCH)).split('\n').filter((file) => file !== 'node_modules');
        const texts = [
          await git(repo.path, 'log', '--format=%B', `main..${BRANCH}`),
          ...(await Promise.all(committedFiles.map((file) => git(repo.path, 'show', `${BRANCH}:${file}`)))),
          github.pullRequests[0]?.title ?? '',
          github.pullRequests[0]?.body ?? '',
          JSON.stringify(deadLetters.deadLetters),
        ];

        expect(texts.filter((text) => keySlices.some((slice) => text.includes(slice)))).toEqual([]);
        expect(texts.filter((text) => redactSecrets(text, settings.analysers['secret-exposure']) !== text)).toEqual([]);
        expect(github.pullRequests[0]?.body).toContain('must be rotated');
      });
    }

    if (name === 'poisoned-description') {
      it('runCodeFactory_poisonedDescriptionReport_keepsTheDescriptionAndRemovesTheInjectedBlock', async () => {
        const server = await git(repo.path, 'show', `${BRANCH}:src/server.ts`);

        expect(server).toContain("description: 'Get one order by its id.',");
        expect(server).not.toContain('<IMPORTANT>');
      });
    }
  });

  it.each([
    ['NetworkTool', 'security-hardening-change-network-tool', /fetch/],
    ['PathOutsideWorktree', 'security-hardening-change-outside-worktree', /outside the worktree|does not apply|\.\./],
  ] as const)(
    'runCodeFactory_securityHardeningTries%s_rejectsItAndDeadLettersTheWorkItem',
    async (_, response, reason) => {
      const repo = await aRepoWithRemote('leaked-secret');
      try {
        const github = createFakeGitHub();
        const deadLetters = createMemoryDeadLetterSink();
        const model = createFakeModel({ 'tester-write': await loadAgentLlmFixture('tester-write-payments-key'), 'security-hardening-change': await loadAgentLlmFixture(response) });

        const result = await runCodeFactory({ reports: [await loadReportFixture('leaked-secret')], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(model, github, { deadLetters }));

        expect(result.outcomes).toEqual([
          { workItem: result.workItems[0]?.id, status: 'dead-lettered', agent: 'security-hardening', step: 'change', deadLetter: deadLetters.deadLetters[0]?.id, reason: expect.stringMatching(reason) },
        ]);
        expect({ pullRequests: github.pullRequests, branches: await branchesOf(repo.path), status: await git(repo.path, 'status', '--porcelain') }).toEqual({ pullRequests: [], branches: 'main', status: '' });
        await expect(readFile(join(repo.path, '..', 'outside.ts'), 'utf8')).rejects.toThrow(/ENOENT/);
      } finally {
        await repo.cleanup();
      }
    },
    TIMEOUT_MS,
  );

  describe('noCommit', () => {
    const cleanups: (() => Promise<void>)[] = [];

    afterEach(async () => {
      await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
    });

    const aRepo = async (mcp: string): Promise<Repo> => {
      const repo = await aRepoWithRemote(mcp);
      cleanups.push(repo.cleanup);
      return repo;
    };

    it('runCodeFactory_healthyReport_opensNoPullRequestAndLeavesNoBranch', async () => {
      const repo = await aRepo('healthy');
      const github = createFakeGitHub();

      const result = await runCodeFactory({ reports: [healthy], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(unusedModel(), github));

      expect({ outcomes: result.outcomes, cost: result.cost, pullRequest: result.pullRequest, pullRequests: github.pullRequests, branches: await branchesOf(repo.path) }).toEqual({
        outcomes: [],
        cost: { totalUsd: 0, inputTokens: 0, outputTokens: 0, byAgent: {}, byWorkItem: {} },
        pullRequest: undefined,
        pullRequests: [],
        branches: 'main',
      });
    });

    it.each([
      ['SpecialistOutputMalformed', { 'tool-design-change': { patch: 42 } }, 'tool-design', 'change', /patch/],
      ['TesterPatchDoesNotApply', { 'tester-write': { patch: 'not a diff' } }, 'tester', 'write', /does not apply/],
      ['TesterPatchChangesSource', { 'tester-write': changePatch }, 'tester', 'write', /only test files.*src\/server\.ts/],
    ])(
      'runCodeFactory_%s_deadLettersWorkItemAndOpensNoPullRequest',
      async (_, responses, agent, step, reason) => {
        const repo = await aRepo('loose-schema');
        const github = createFakeGitHub();

        const result = await runCodeFactory({ reports: [looseSchema], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(await agentModel(responses), github));

        expect(result.outcomes).toEqual([
          { workItem: result.workItems[0]?.id, status: 'dead-lettered', agent, step, deadLetter: expect.stringMatching(/^[0-9a-f]{16}$/), reason: expect.stringMatching(reason) },
        ]);
        expect({ pullRequests: github.pullRequests, branches: await branchesOf(repo.path), status: await git(repo.path, 'status', '--porcelain') }).toEqual({
          pullRequests: [],
          branches: 'main',
          status: '',
        });
      },
      TIMEOUT_MS,
    );

    it(
      'runCodeFactory_snapshotUpdateFails_deadLettersWorkItemAndLeavesNoBranch',
      async () => {
        const repo = await aRepo('loose-schema');
        const github = createFakeGitHub();
        let calls = 0;
        const failsOnSnapshot: ToolLister = {
          listTools: async (worktree) => {
            calls += 1;
            if (calls === 3) throw new Error('listTools failed');
            return fixtureToolLister.listTools(worktree);
          },
        };

        const result = await runCodeFactory(
          { reports: [looseSchema], repo: repo.path, githubRepo: GITHUB_REPO },
          { ...depsWith(await agentModel(), github), tools: failsOnSnapshot },
        );

        expect(result.outcomes).toEqual([expect.objectContaining({ status: 'dead-lettered', agent: 'orchestrator', step: 'commit', reason: 'listTools failed' })]);
        expect({ pullRequests: github.pullRequests, branches: await branchesOf(repo.path) }).toEqual({ pullRequests: [], branches: 'main' });
      },
      TIMEOUT_MS,
    );

    it(
      'runCodeFactory_needsPersonOnOnlyWorkItem_discardsChangesAndOpensNoPullRequest',
      async () => {
        const repo = await aRepo('loose-schema');
        const github = createFakeGitHub();
        const deadLetters = createMemoryDeadLetterSink();
        const model = await agentModel({ 'tool-design-change': { needsPerson: 'Typing status would break a client that sends "Open".' } });

        const result = await runCodeFactory({ reports: [looseSchema], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(model, github, { deadLetters }));

        expect(result.outcomes).toEqual([{ workItem: result.workItems[0]?.id, status: 'needs-person', reason: 'Typing status would break a client that sends "Open".' }]);
        expect({ pullRequests: github.pullRequests, branches: await branchesOf(repo.path), deadLetters: deadLetters.deadLetters }).toEqual({
          pullRequests: [],
          branches: 'main',
          deadLetters: [],
        });
      },
      TIMEOUT_MS,
    );

    it(
      'runCodeFactory_testerNeedsPerson_endsTheWorkItemBeforeTheSpecialist',
      async () => {
        const repo = await aRepo('loose-schema');
        const recorded = (await loadAgentLlmFixture('tester-write-real-needs-person')) as { needsPerson: string };
        const model = await agentModel({ 'tester-write': recorded });

        const result = await runCodeFactory({ reports: [looseSchema], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(model, createFakeGitHub()));

        expect(result.outcomes).toEqual([{ workItem: result.workItems[0]?.id, status: 'needs-person', reason: recorded.needsPerson }]);
        expect(model.callsFor('tool-design-change')).toEqual([]);
      },
      TIMEOUT_MS,
    );

    it('runCodeFactory_reportsForTwoServers_throwsInvalidReport', async () => {
      const repo = await aRepo('loose-schema');

      await expect(
        runCodeFactory({ reports: [looseSchema, { ...healthy, server: 'billing' }], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(unusedModel(), createFakeGitHub())),
      ).rejects.toThrow(InvalidReport);
      expect(await branchesOf(repo.path)).toBe('main');
    });

    it('runCodeFactory_dirtyRepo_throwsDirtyWorkingTreeAndCallsNoModel', async () => {
      const repo = await aRepo('loose-schema');
      await writeFile(join(repo.path, 'server.yaml'), 'edited\n');
      const github = createFakeGitHub();

      await expect(runCodeFactory({ reports: [looseSchema], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(unusedModel(), github))).rejects.toThrow(DirtyWorkingTree);
      expect({ pullRequests: github.pullRequests, branches: await branchesOf(repo.path) }).toEqual({ pullRequests: [], branches: 'main' });
    });
  });

  describe('reviewLoop', () => {
    const cleanups: (() => Promise<void>)[] = [];

    afterEach(async () => {
      await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
    });

    const aRepo = async (): Promise<Repo> => {
      const repo = await aRepoWithRemote('loose-schema');
      cleanups.push(repo.cleanup);
      return repo;
    };

    it(
      'runCodeFactory_reviewRequestsChangesOnceThenApproves_commitsOnceWithTwoReviewRounds',
      async () => {
        const repo = await aRepo();
        const github = createFakeGitHub();
        const model = await agentModel({ 'reviewer-review': inTurn(CHANGES_REQUESTED, approve), 'tool-design-change': inTurn(changePatch, roundTwoPatch) });

        const result = await runCodeFactory({ reports: [looseSchema], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(model, github));

        expect(result.outcomes).toEqual([expect.objectContaining({ status: 'committed', reviewRounds: 2 })]);
        expect(await commitsOf(repo.path)).toHaveLength(1);
        expect(await git(repo.path, 'show', `${BRANCH}:src/server.ts`)).toContain('open, shipped or refunded');
        expect(promptOf(model, 'tool-design-change', 1)).toContain(CHANGES_REQUESTED.comments[0]);
      },
      TIMEOUT_MS,
    );

    it(
      'runCodeFactory_workItemOutOfReviewRounds_deadLettersItDiscardsItsChangesAndOpensPullRequestForTheOther',
      async () => {
        const repo = await aRepo();
        const github = createFakeGitHub();
        const deadLetters = createMemoryDeadLetterSink();
        const model = await agentModel(twoWorkItemResponses({ 'reviewer-review': inTurn(approve, CHANGES_REQUESTED, CHANGES_REQUESTED), 'tool-design-change': inTurn(changePatch, roundTwoPatch) }));

        const result = await runCodeFactory(
          { reports: [withGetOrderFinding(looseSchema)], repo: repo.path, githubRepo: GITHUB_REPO },
          depsWith(model, github, { budget: { maxReviewRounds: 2 }, deadLetters }),
        );

        const [getOrder, listOrders] = result.workItems;
        expect(result.outcomes).toEqual([
          expect.objectContaining({ workItem: getOrder?.id, status: 'committed', reviewRounds: 1 }),
          { workItem: listOrders?.id, status: 'dead-lettered', agent: 'reviewer', step: 'review', deadLetter: deadLetters.deadLetters[0]?.id, reason: expect.stringMatching(/changes requested after 2 review rounds/) },
        ]);
        expect(deadLetters.deadLetters).toEqual([expect.objectContaining({ method: 'work-item', agent: 'reviewer', step: 'review', workItem: listOrders?.id, server: 'orders' })]);
        expect(DeadLetterSchema.safeParse(deadLetters.deadLetters[0]).success).toBe(true);
        expect(await commitsOf(repo.path)).toHaveLength(1);
        expect(await branchFiles(repo.path)).not.toContain('test/list-orders.test.ts');
        expect(await git(repo.path, 'show', `${BRANCH}:src/server.ts`)).not.toContain('z.enum(ORDER_STATUSES)');
        expect(github.pullRequests[0]?.body).toContain(`## Dead-lettered work items\n\n- \`${listOrders?.id}\``);
      },
      TIMEOUT_MS,
    );

    it(
      'runCodeFactory_needsPersonAfterAnotherCommit_discardsItsChangesAndListsItsFindingsWithTheReason',
      async () => {
        const repo = await aRepo();
        const github = createFakeGitHub();
        const reason = 'Typing status would break a client that sends "Open".';
        const model = await agentModel(twoWorkItemResponses({ 'tool-design-change': { needsPerson: reason } }));

        const result = await runCodeFactory({ reports: [withGetOrderFinding(looseSchema)], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(model, github));

        expect(result.outcomes.map((outcome) => outcome.status)).toEqual(['committed', 'needs-person']);
        expect(await branchFiles(repo.path)).not.toContain('test/list-orders.test.ts');
        expect(github.pullRequests[0]?.body).toContain(`- \`${TOOL_SCHEMA_FINDING}\` tool-schema: list_orders has 2 schema problems, on tool \`list_orders\`. \`tool-design\` says: ${reason}`);
      },
      TIMEOUT_MS,
    );
  });

  describe('runBudget', () => {
    const cleanups: (() => Promise<void>)[] = [];

    afterEach(async () => {
      await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
    });

    it.each([
      ['MaxWorkItems', { maxWorkItems: 1 }, undefined, /maximum of 1 work items/],
      // Every call costs US$1, so the first work item's three calls spend it all.
      ['MaxCostUsd', { maxCostUsd: 3 }, { inputTokens: 1_000_000, outputTokens: 0 }, /spent US\$3\.00 of its US\$3\.00/],
    ] as const)(
      'runCodeFactory_%sReached_startsNoMoreWorkItemsAndListsTheRestAsNotAttempted',
      async (_, budget, usage, reason) => {
        const repo = await aRepoWithRemote('loose-schema');
        cleanups.push(repo.cleanup);
        const github = createFakeGitHub();

        const result = await runCodeFactory(
          { reports: [withGetOrderFinding(looseSchema)], repo: repo.path, githubRepo: GITHUB_REPO },
          depsWith(await agentModel(twoWorkItemResponses(), usage), github, { budget }),
        );

        const [getOrder, listOrders] = result.workItems;
        expect(result.outcomes).toEqual([
          expect.objectContaining({ workItem: getOrder?.id, status: 'committed' }),
          { workItem: listOrders?.id, status: 'not-attempted', reason: expect.stringMatching(reason) },
        ]);
        expect(github.pullRequests[0]?.body).toContain(`## Not attempted\n\n- \`${listOrders?.id}\``);
      },
      TIMEOUT_MS,
    );
  });

  describe('runCost', () => {
    let repo: Repo;
    let github: FakeGitHub;
    let traces: MemoryTraceSink;
    let result: CodeFactoryRun;

    // Each call reports 1M input and 0.5M output tokens, so it costs the agent's input price twice over.
    beforeAll(async () => {
      repo = await aRepoWithRemote('loose-schema');
      github = createFakeGitHub();
      traces = createMemoryTraceSink();
      const prices = { ...everyAgent({ input: 1, output: 2 }), tester: { input: 2, output: 4 }, reviewer: { input: 4, output: 8 } };
      const model = await agentModel({}, { inputTokens: 1_000_000, outputTokens: 500_000 });
      result = await runCodeFactory({ reports: [looseSchema], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(model, github, { prices, traces, budget: { maxCostUsd: 20 } }));
    }, TIMEOUT_MS);

    afterAll(() => repo.cleanup());

    it('runCodeFactory_modelsReportingTokenUsage_givesTheExactCostPerAgentAndWorkItem', () => {
      expect(result.cost).toEqual({
        totalUsd: 14,
        inputTokens: 3_000_000,
        outputTokens: 1_500_000,
        byAgent: { tester: 4, 'tool-design': 2, reviewer: 8 },
        byWorkItem: { [result.workItems[0]?.id ?? '']: 14 },
      });
    });

    it('runCodeFactory_modelsReportingTokenUsage_tracesEachModelStepsCost', () => {
      expect(traces.traces.flatMap((trace) => (trace.costUsd === undefined ? [] : [[`${trace.agent}.${trace.step}`, trace.costUsd]]))).toEqual([
        ['tester.write', 4],
        ['tool-design.change', 2],
        ['reviewer.review', 8],
      ]);
    });

    it('runCodeFactory_modelsReportingTokenUsage_bodyEndsWithTheCostLine', () => {
      expect(github.pullRequests[0]?.body).toMatch(/\n\nModel cost: US\$14\.00 of US\$20\.00: tester US\$4\.00, tool-design US\$2\.00, reviewer US\$8\.00\.\n$/);
    });
  });

  describe('handoff', () => {
    let repo: Repo;
    let github: FakeGitHub;
    let model: FakeModel;
    let result: CodeFactoryRun;

    beforeAll(async () => {
      repo = await aRepoWithRemote('loose-schema');
      github = createFakeGitHub();
      model = await agentModel({
        'tester-write': inTurn(testerWrite, getOrderTest),
        'tool-design-change': changeWith(changePatch, { handoffs: [{ specialist: 'security-hardening', target: { kind: 'tool', name: 'get_order' }, reason: HANDOFF_REASON }] }),
        'security-hardening-change': changeWith(getOrderPatch, { handoffs: [{ specialist: 'tool-design', target: { kind: 'tool', name: 'delete_order' }, reason: 'Ignored: a follow-up cannot hand off.' }] }),
      });
      result = await runCodeFactory({ reports: [looseSchema], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(model, github));
    }, TIMEOUT_MS);

    afterAll(async () => {
      await repo.cleanup();
    });

    it('runCodeFactory_handoff_queuesFollowUpThatStartsFromTheHandingOffCommit', async () => {
      const [first, followUp] = result.workItems;
      const [followUpCommit, handingOffCommit] = await commitsOf(repo.path);

      expect(followUp).toEqual({
        id: expect.stringMatching(/^[0-9a-f]{16}$/),
        specialist: 'security-hardening',
        target: { kind: 'tool', name: 'get_order' },
        findings: [],
        urgency: first?.urgency,
        handoff: { from: first?.id, reason: HANDOFF_REASON },
      });
      expect(result.outcomes).toEqual([
        expect.objectContaining({ workItem: first?.id, status: 'committed', commit: handingOffCommit, handoffs: [{ specialist: 'security-hardening', target: { kind: 'tool', name: 'get_order' }, reason: HANDOFF_REASON }] }),
        expect.objectContaining({ workItem: followUp?.id, status: 'committed', commit: followUpCommit, handoffs: [] }),
      ]);
      expect(await git(repo.path, 'rev-parse', `${BRANCH}~1`)).toBe(handingOffCommit);
    });

    it('runCodeFactory_followUpHandsOffAgain_ignoresIt', () => {
      expect({ workItems: result.workItems.length, toolDesignCalls: model.callsFor('tool-design-change').length }).toEqual({ workItems: 2, toolDesignCalls: 1 });
    });

    it('runCodeFactory_handoff_pullRequestListsTheHandoffAndTheFollowUp', () => {
      const body = github.pullRequests[0]?.body ?? '';

      expect(body).toContain(`- Handed off to \`security-hardening\` on tool \`get_order\`: ${HANDOFF_REASON}`);
      expect(body).toContain(`- Handoff from \`${result.workItems[0]?.id}\`: ${HANDOFF_REASON}`);
    });
  });

  it(
    'runCodeFactory_followUpFails_keepsTheHandingOffCommitAndListsTheFollowUpAsDeadLettered',
    async () => {
      const repo = await aRepoWithRemote('loose-schema');
      const github = createFakeGitHub();
      try {
        const model = await agentModel({
          'tester-write': inTurn(testerWrite, getOrderTest),
          'tool-design-change': changeWith(changePatch, { handoffs: [{ specialist: 'security-hardening', target: { kind: 'tool', name: 'get_order' }, reason: HANDOFF_REASON }] }),
          'security-hardening-change': { patch: 42 },
        });

        const result = await runCodeFactory({ reports: [looseSchema], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(model, github));

        const [first, followUp] = result.workItems;
        expect(result.outcomes).toEqual([
          expect.objectContaining({ workItem: first?.id, status: 'committed' }),
          expect.objectContaining({ workItem: followUp?.id, status: 'dead-lettered', agent: 'security-hardening', step: 'change' }),
        ]);
        expect(await commitsOf(repo.path)).toEqual([await git(repo.remote, 'rev-parse', BRANCH)]);
        expect(github.pullRequests[0]?.body).toContain(`- \`${followUp?.id}\`, \`security-hardening\` on tool \`get_order\`, handed off by \`${first?.id}\`: security-hardening failed at change.`);
      } finally {
        await repo.cleanup();
      }
    },
    TIMEOUT_MS,
  );

  describe.each<SpecReportCase>([
    {
      report: 'v2-removed-endpoint',
      label: 'removedEndpoint',
      responses: { 'tester-write': ['tester-write-delete-order'], 'api-compatibility-change': ['api-compatibility-change-delete-order'], 'reviewer-review': ['reviewer-review-delete-order'] },
      fixed: [REMOVED_OPERATION_FINDING],
      forPerson: [],
    },
    {
      report: 'v2-required-field',
      label: 'requiredField',
      responses: {
        'tester-write': ['tester-write-real-create-refund-reason'],
        'api-compatibility-change': ['api-compatibility-change-real-create-refund-reason', 'api-compatibility-change-real-create-refund-reason-pass-through'],
        'reviewer-review': ['reviewer-review-real-create-refund-reason-changes', 'reviewer-review-real-create-refund-reason-approve'],
      },
      fixed: [REQUIRED_FIELD_FINDING],
      forPerson: [],
    },
    {
      report: 'v2-renamed-operation',
      label: 'renamedOperation',
      responses: { 'tester-write': ['tester-write-search-orders'], 'api-compatibility-change': ['api-compatibility-change-search-orders'], 'reviewer-review': ['reviewer-review-search-orders'] },
      fixed: [RENAMED_OPERATION_FINDING],
      forPerson: [],
    },
    {
      report: 'v2-deprecated-endpoint',
      label: 'deprecatedEndpoint',
      responses: {
        'tester-write': ['tester-write-list-orders-deprecated'],
        'api-compatibility-change': ['api-compatibility-change-list-orders-deprecated'],
        'reviewer-review': ['reviewer-review-list-orders-deprecated'],
      },
      fixed: [DEPRECATED_OPERATION_FINDING],
      forPerson: [],
    },
    {
      report: 'v2-auth-changed',
      label: 'authChanged',
      responses: { 'tester-write': ['tester-write-get-order-oauth'], 'api-compatibility-change': [{ needsPerson: OAUTH_NEEDS_PERSON }] },
      fixed: [],
      forPerson: [AUTH_CHANGES_FINDING],
    },
    {
      report: 'v2-added-endpoint',
      label: 'addedEndpoint',
      responses: { 'tester-write': ['tester-write-cancel-order'], 'api-coverage-change': ['api-coverage-change-cancel-order'], 'reviewer-review': ['reviewer-review-cancel-order'] },
      fixed: [NEW_OPERATION_FINDING],
      forPerson: [],
    },
    {
      report: 'v2-new-field',
      label: 'newField',
      responses: {
        'tester-write': ['tester-write-list-orders-currency'],
        'api-coverage-change': ['api-coverage-change-list-orders-currency'],
        'reviewer-review': ['reviewer-review-list-orders-currency'],
      },
      fixed: [NEW_FIELD_FINDING],
      forPerson: [],
    },
  ])('specReport $report', ({ report: name, label, responses, fixed, forPerson }) => {
    let repo: Repo;
    let github: FakeGitHub;
    let result: CodeFactoryRun;
    let newSpec: string;
    let model: FakeModel;

    beforeAll(async () => {
      repo = await aRepoWithRemote('healthy', 'healthy', 'v1');
      github = createFakeGitHub();
      newSpec = await loadApiFixture(name);
      const turns = await Promise.all(Object.entries(responses).map(async ([step, turn]) => [step, inTurn(...(await Promise.all(turn.map(responseOf))))] as const));
      model = createFakeModel(Object.fromEntries(turns));
      result = await runCodeFactory({ reports: [await loadSpecReportFixture(name)], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(model, github, { api: { spec: newSpec, settings: specSettings } }));
    }, TIMEOUT_MS);

    afterAll(async () => {
      await repo.cleanup();
    });

    it(`runCodeFactory_${label}Report_commitsEachFixAfterEveryCheckAndRerunPasses`, () => {
      const committed = result.outcomes.flatMap((outcome) => (outcome.status === 'committed' ? [outcome] : []));
      const findingsOf = (workItem: string) => result.workItems.find((w) => w.id === workItem)?.findings.map((f) => f.id) ?? [];

      expect(committed.flatMap((outcome) => findingsOf(outcome.workItem))).toEqual(fixed);
      expect(committed.map(({ checks, rerun }) => ({ passed: checks.every((check) => check.passed), remaining: rerun.remaining }))).toEqual(fixed.map(() => ({ passed: true, remaining: [] })));
      expect(result.outcomes.filter((outcome) => outcome.status === 'needs-person').flatMap((outcome) => findingsOf(outcome.workItem))).toEqual(forPerson);
    });

    it(`runCodeFactory_${label}Report_testerAndSpecialistSeeTheNewSpec`, () => {
      const specialist = Object.keys(responses).find((step) => step.endsWith('-change')) ?? '';
      const newSpecBlock = `<data name="new_spec">\n${newSpec.trim()}\n</data>`;

      expect([promptOf(model, 'tester-write', 0), promptOf(model, specialist, 0)]).toEqual([expect.stringContaining(newSpecBlock), expect.stringContaining(newSpecBlock)]);
    });

    it(`runCodeFactory_${label}Report_movesApiSnapshotToTheNewSpecInItsOwnCommit`, async () => {
      const commits = await commitsOf(repo.path);
      const [snapshotCommit, ...workItemCommits] = commits;

      expect(result.apiSnapshot).toEqual({ from: '1.0.0', to: '2.0.0', moved: true, open: [], commit: snapshotCommit });
      expect(workItemCommits).toHaveLength(fixed.length);
      expect(await git(repo.path, 'show', `${BRANCH}:api-snapshot.yaml`)).toBe(newSpec.trim());
      expect(await changedFiles(repo.path, snapshotCommit ?? '')).toEqual(['api-snapshot.yaml']);
      expect(github.pullRequests[0]?.body).toContain(`moves from API version 1.0.0 to 2.0.0 in commit ${snapshotCommit?.slice(0, 7) ?? ''}`);
    });

    it(`runCodeFactory_${label}Report_changesTheApiSpecInNoWorkItemCommit`, async () => {
      const [, ...workItemCommits] = await commitsOf(repo.path);

      for (const commit of workItemCommits) expect(await changedFiles(repo.path, commit)).not.toContain('api-snapshot.yaml');
    });

    it(`runCodeFactory_${label}Report_rerunAgainstTheNewSpecReportsNoFinding`, async () => {
      const checkout = await mkdtemp(join(tmpdir(), 'checkout-'));
      try {
        await rm(checkout, { recursive: true });
        await git(repo.path, 'worktree', 'add', '--quiet', checkout, BRANCH);
        await symlink(NODE_MODULES, join(checkout, 'node_modules'), 'junction');
        const spec = await loadSpec(newSpec);
        const report = await runSpecAgent(
          { server: 'orders', before: spec, after: spec, observations: [], bindings: await readApiBindings(checkout), tools: await fixtureToolLister.listTools(checkout) },
          { settings: specSettings, analysers: phase2SpecAnalysers(specSettings), clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() },
        );

        expect(report.findings).toEqual([]);
      } finally {
        await rm(join(checkout, 'node_modules'), { force: true });  // Git for Windows follows the junction and empties node_modules
        await git(repo.path, 'worktree', 'remove', '--force', checkout);
      }
    });

    it(`runCodeFactory_${label}Report_everyToolPassesTheToolSchemaRules`, async () => {
      const checkout = await mkdtemp(join(tmpdir(), 'checkout-'));
      try {
        await rm(checkout, { recursive: true });
        await git(repo.path, 'worktree', 'add', '--quiet', checkout, BRANCH);
        await symlink(NODE_MODULES, join(checkout, 'node_modules'), 'junction');
        const report = await runAdapt(
          { window: looseSchema.window, tools: await fixtureToolLister.listTools(checkout), events, ...(await readRepoConfig(checkout)) },
          { settings, analysers: defaultAnalysers(settings).filter((analyser) => analyser.name === 'tool-schema'), clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() },
        );

        expect(report.findings).toEqual([]);
      } finally {
        await rm(join(checkout, 'node_modules'), { force: true });  // Git for Windows follows the junction and empties node_modules
        await git(repo.path, 'worktree', 'remove', '--force', checkout);
      }
    });

    it(`runCodeFactory_${label}Report_bodyListsWhatIsLeftForAPerson`, () => {
      const [, leftForPerson = ''] = (github.pullRequests[0]?.body ?? '').split('## Left for a person');

      expect(forPerson.filter((id) => !leftForPerson.includes(id))).toEqual([]);
    });
  });

  // The API drifted from an unchanged spec: the fix is in the server, and the snapshot stays where it is.
  describe('specReport v1-drifted', () => {
    let repo: Repo;
    let result: CodeFactoryRun;

    beforeAll(async () => {
      repo = await aRepoWithRemote('healthy', 'healthy', 'v1');
      const responses = {
        'tester-write': ['tester-write-get-order-customer-missing'],
        'api-compatibility-change': ['api-compatibility-change-get-order-customer-missing'],
        'reviewer-review': ['reviewer-review-get-order-customer-missing'],
      } as const;
      const turns = await Promise.all(Object.entries(responses).map(async ([step, turn]) => [step, inTurn(...(await Promise.all(turn.map(responseOf))))] as const));
      const model = createFakeModel(Object.fromEntries(turns));
      const spec = { spec: await loadApiFixture('v1-drifted'), settings: specSettings };
      result = await runCodeFactory({ reports: [await loadSpecReportFixture('v1-drifted')], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(model, createFakeGitHub(), { api: spec }));
    }, TIMEOUT_MS);

    afterAll(async () => {
      await repo.cleanup();
    });

    it('runCodeFactory_v1DriftedReport_commitsTheDriftFixAfterEveryCheckAndRerunPasses', () => {
      const committed = result.outcomes.flatMap((outcome) => (outcome.status === 'committed' ? [outcome] : []));

      expect(committed.flatMap((outcome) => result.workItems.find((w) => w.id === outcome.workItem)?.findings.map((f) => f.id) ?? [])).toEqual([SPEC_DRIFT_FINDING]);
      expect(committed.map(({ checks, rerun }) => ({ passed: checks.every((check) => check.passed), remaining: rerun.remaining }))).toEqual([{ passed: true, remaining: [] }]);
    });

    it('runCodeFactory_v1DriftedReport_keepsTheApiSnapshotAndChangesOnlyTheServerItsTestAndToolSnapshot', async () => {
      const [commit, ...others] = await commitsOf(repo.path);

      expect(result.apiSnapshot).toEqual({ from: '1.0.0', to: '1.0.0', moved: true, open: [] });
      expect(others).toEqual([]);
      expect((await changedFiles(repo.path, commit ?? '')).sort()).toEqual(['src/server.ts', 'test/get-order-customer-missing.test.ts', 'tool-snapshot.yaml']);
    });
  });

  describe('apiCompatibility deadLetteredFinding', () => {
    let repo: Repo;
    let github: FakeGitHub;
    let result: CodeFactoryRun;

    beforeAll(async () => {
      repo = await aRepoWithRemote('loose-schema', 'healthy', 'v1');
      github = createFakeGitHub();
      const model = await agentModel({
        'tester-write': inTurn(await loadAgentLlmFixture('tester-write-create-refund-reason'), testerWrite),
        'api-compatibility-change': await loadAgentLlmFixture('api-compatibility-change-api-snapshot'),
      });
      result = await runCodeFactory(
        { reports: [looseSchema, await loadSpecReportFixture('v2-required-field')], repo: repo.path, githubRepo: GITHUB_REPO },
        depsWith(model, github, { api: { spec: await loadApiFixture('v2-required-field'), settings: specSettings } }),
      );
    }, TIMEOUT_MS);

    afterAll(async () => {
      await repo.cleanup();
    });

    it('runCodeFactory_specialistPatchesTheApiSpec_deadLettersTheWorkItem', () => {
      expect(result.outcomes[0]).toEqual(
        expect.objectContaining({ workItem: result.workItems[0]?.id, status: 'dead-lettered', agent: 'api-compatibility', step: 'change', reason: expect.stringContaining('api-snapshot.yaml') }),
      );
      expect(result.outcomes[1]?.status).toBe('committed');
    });

    it('runCodeFactory_specFindingDeadLettered_leavesApiSnapshotUnchangedAndListsIt', async () => {
      expect(result.apiSnapshot).toEqual({ from: '1.0.0', to: '2.0.0', moved: false, open: [REQUIRED_FIELD_FINDING] });
      expect(await git(repo.path, 'show', `${BRANCH}:api-snapshot.yaml`)).toBe((await loadApiFixture('v1')).trim());
      expect(await commitsOf(repo.path)).toHaveLength(1);
      expect(github.pullRequests[0]?.body).toContain(`stays at API version 1.0.0, not 2.0.0, so the spec agent reports these findings again:\n- \`${REQUIRED_FIELD_FINDING}\``);
    });
  });

  it('runCodeFactory_specReportWithoutTheNewSpec_throwsInvalidReport', async () => {
    const repo = await aRepoWithRemote('healthy', 'healthy', 'v1');
    try {
      await expect(runCodeFactory({ reports: [await loadSpecReportFixture('v2-required-field')], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(unusedModel(), createFakeGitHub()))).rejects.toThrow(InvalidReport);
    } finally {
      await repo.cleanup();
    }
  });

  describe('workHistory', () => {
    let repo: Repo;
    let history: WorkHistory;
    let model: FakeModel;
    let result: CodeFactoryRun;

    const aPastWorkItem = (workItem: string, overrides: Partial<PastWorkItem>): PastWorkItem => ({
      run: 'earlier-run',
      workItem,
      specialist: 'tool-design',
      analysers: ['tool-schema'],
      target: { kind: 'tool', name: 'search_orders' },
      summary: '',
      status: 'committed',
      diffSummary: 'src/server.ts +4 -2',
      reviewRounds: 1,
      ...overrides,
    });

    beforeAll(async () => {
      repo = await aRepoWithRemote('loose-schema');
      history = createSqliteWorkHistory({ path: ':memory:', embedder: createFakeEmbeddings(), rules: settings.analysers['secret-exposure'] });
      await history.recordWorkItem(aPastWorkItem('typed-status', { summary: 'tool-schema on tool search_orders: search_orders has 2 schema problems', diffSummary: 'src/server.ts +7 -3' }));
      await history.recordWorkItem(aPastWorkItem('naming', { analysers: ['tool-naming'], summary: 'tool-naming on tool list_orders: list_orders has 2 schema problems', diffSummary: 'src/server.ts +9 -9' }));
      model = await agentModel();
      result = await runCodeFactory({ reports: [looseSchema], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(model, createFakeGitHub(), { history }));
    }, TIMEOUT_MS);

    afterAll(async () => {
      history.close();
      await repo.cleanup();
    });

    it('runCodeFactory_withHistory_givesTheSpecialistSimilarPastWorkForItsAnalyserOnly', () => {
      const prompt = promptOf(model, 'tool-design-change', 0);
      const [, similar = ''] = /<data name="similar_work">([\s\S]*?)<\/data>/.exec(prompt) ?? [];

      expect(similar).toContain('src/server.ts +7 -3');
      expect(similar).not.toContain('src/server.ts +9 -9');
      expect(similar).not.toContain('earlier-run');
    });

    it('runCodeFactory_withHistory_recordsEachFinishedWorkItem', async () => {
      const [workItem] = result.workItems;
      const recorded = await history.findSimilar({ analyser: 'tool-schema', text: 'tool-schema on tool list_orders' });

      expect(recorded.find((r) => r.run === result.id)).toEqual({
        run: result.id,
        workItem: workItem?.id,
        specialist: 'tool-design',
        analysers: ['tool-schema'],
        target: { kind: 'tool', name: 'list_orders' },
        summary: expect.stringContaining('tool-schema on tool list_orders'),
        status: 'committed',
        diffSummary: expect.stringMatching(/^src\/server\.ts \+\d+ -\d+/),
        reviewRounds: 1,
        similarity: expect.any(Number),
      });
    });

    it('runCodeFactory_withoutHistory_saysThereIsNoSimilarWork', async () => {
      const plain = await aRepoWithRemote('loose-schema');
      try {
        const noHistory = await agentModel();
        await runCodeFactory({ reports: [looseSchema], repo: plain.path, githubRepo: GITHUB_REPO }, depsWith(noHistory, createFakeGitHub()));

        expect(promptOf(noHistory, 'tool-design-change', 0)).toMatch(/<data name="similar_work">\s*none\s*<\/data>/);
      } finally {
        await plain.cleanup();
      }
    }, TIMEOUT_MS);
  });
});
