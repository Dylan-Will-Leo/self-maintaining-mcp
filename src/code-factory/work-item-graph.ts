import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { Annotation, type BaseCheckpointSaver, END, START, StateGraph } from '@langchain/langgraph';
import { z } from 'zod';
import { AnalyserNameSchema } from '../mcp/index.js';
import { asData, canonicalJson, errorReason, TargetSchema } from '../shared/index.js';
import { type RunSpend, tokenUsage } from './budget.js';
import type { GitClient } from './git-client.js';
import type { WorkItem } from './intake.js';
import type { MemoryAgent, MemoryStore } from './memory-store.js';
import { type AgentPrompt, loadInstructions, REVIEWER_REVIEW, SPECIALIST_CHANGE, TESTER_WRITE } from './prompts.js';
import { type RerunDeps, type RerunResult, rerunAnalysers } from './rerun.js';
import { SPECIALIST_NAMES } from './routing.js';
import type { WorkspaceTools } from './tools.js';

export const CHECK_COMMANDS = ['npm test', 'npm run lint', 'npm run typecheck'] as const;

export type CheckResult = { readonly command: (typeof CHECK_COMMANDS)[number]; readonly passed: boolean };

export type StepFailure = { readonly agent: MemoryAgent; readonly step: string; readonly reason: string };

export const HandoffSchema = z.strictObject({ specialist: z.enum(SPECIALIST_NAMES), target: TargetSchema, reason: z.string().min(1) }).readonly();

export type Handoff = z.infer<typeof HandoffSchema>;

export type WorkItemResult =
  | {
      readonly status: 'approved';
      readonly checks: readonly CheckResult[];
      readonly rerun: RerunResult;
      readonly comments: readonly string[];
      readonly reviewRounds: number;
      readonly handoffs: readonly Handoff[];
    }
  | { readonly status: 'needs-person'; readonly reason: string }
  | { readonly status: 'failed'; readonly failure: StepFailure };

export type WorkItemDeps = {
  readonly models: Readonly<Record<MemoryAgent, BaseChatModel>>;
  readonly memory: MemoryStore;
  readonly git: GitClient;
  readonly workspace: WorkspaceTools;
  readonly rerun: RerunDeps;
  readonly checkpointer: BaseCheckpointSaver;
  readonly budget: RunSpend;
  readonly maxReviewRounds: number;
};

export type WorkItemRequest = { readonly run: string; readonly server: string; readonly worktree: string; readonly workItem: WorkItem };

const PatchSchema = z.strictObject({ patch: z.string().min(1) });

// One object rather than a union, since a function call's parameters must be an object.
const ChangeSchema = z
  .strictObject({
    patch: z.string().min(1).optional(),
    handoffs: z.array(HandoffSchema).optional(),
    needsPerson: z.string().min(1).optional(),  // why the fix isn't safe to automate
  })
  .refine((change) => (change.patch === undefined) !== (change.needsPerson === undefined), { message: 'return either patch or needsPerson' })
  .refine((change) => change.needsPerson === undefined || change.handoffs === undefined, { message: 'needsPerson takes no handoffs' });

const ReviewSchema = z.strictObject({ verdict: z.enum(['approve', 'changes-requested']), comments: z.array(z.string().min(1)) });

const latest = <T>(initial: () => T) => Annotation<T>({ reducer: (_, next) => next, default: initial });

const State = Annotation.Root({
  testOutput: Annotation<string>,
  checks: Annotation<readonly CheckResult[]>,
  rerun: Annotation<RerunResult>,
  verdict: Annotation<z.infer<typeof ReviewSchema>['verdict']>,
  comments: latest<readonly string[]>(() => []),  // the reviewer's, from its last review
  reviewRounds: latest(() => 0),
  handoffs: Annotation<readonly Handoff[]>({ reducer: (all, next) => [...all, ...next], default: () => [] }),  // from every round
  needsPerson: Annotation<string | undefined>,
  failure: Annotation<StepFailure | undefined>,
});

type WorkItemState = typeof State.State;

class StepFailed extends Error {
  override readonly name = 'StepFailed';
}

// tester.write → specialist.change → tester.verify → reviewer.review, and back to specialist.change while the reviewer
// requests changes and review rounds are left. A failed step, or a specialist that says it needs a person, ends the graph.
export async function runWorkItem({ run, server, worktree, workItem }: WorkItemRequest, deps: WorkItemDeps): Promise<WorkItemResult> {
  const analysers = [...new Set(workItem.findings.flatMap((f) => AnalyserNameSchema.safeParse(f.analyser).data ?? []))];
  const findings = asData(JSON.stringify(workItem.handoff === undefined ? workItem.findings : { handoff: workItem.handoff, findings: workItem.findings }, null, 2));

  const ask = async <T>(agent: MemoryAgent, prompt: AgentPrompt, schema: z.ZodType<T>, data: Readonly<Record<string, string>>): Promise<T> => {
    deps.budget.assertCanCall();
    const instructions = await loadInstructions(prompt, deps.memory, { agent, server, analysers });
    const messages: BaseMessage[] = await prompt.template.formatMessages({ instructions, ...data });
    const { raw } = await deps.models[agent].withStructuredOutput(schema, { name: `${agent}-${prompt.step}`, method: 'functionCalling', includeRaw: true }).invoke(messages);
    deps.budget.charge(agent, tokenUsage(raw));
    // The tool call's own arguments, so a schema error names the field the model got wrong.
    const parsed = schema.safeParse(AIMessage.isInstance(raw) ? raw.tool_calls?.[0]?.args : undefined);
    if (!parsed.success) throw new StepFailed(`invalid output: ${z.prettifyError(parsed.error)}`);
    return parsed.data;
  };

  const runCheck = async (command: CheckResult['command']) => {
    const output = await deps.workspace.runCommand.invoke({ command });
    return { command, passed: /^exit code 0(\n|$)/.test(output), output };
  };

  const files = async (): Promise<string> => {
    const paths = await deps.git.listFiles(worktree);
    const contents = await Promise.all(paths.map(async (path) => ({ path, text: await deps.workspace.readFile.invoke({ path }) })));
    return asData(contents.filter(({ text }) => !text.includes('\0')).map(({ path, text }) => `--- ${path} ---\n${text}`).join('\n'));
  };

  const step =
    (agent: MemoryAgent, name: string, body: (state: WorkItemState) => Promise<Partial<WorkItemState>>) =>
    async (state: WorkItemState): Promise<Partial<WorkItemState>> => {
      try {
        return await body(state);
      } catch (error) {
        return { failure: { agent, step: name, reason: errorReason(error) } };
      }
    };

  const testerWrite = step('tester', 'write', async () => {
    const { patch } = await ask('tester', TESTER_WRITE, PatchSchema, { findings, files: await files() });
    const notTests = patchPaths(patch).filter((path) => !isTestPath(path));
    if (notTests.length > 0) throw new StepFailed(`the tester may change only test files, not ${notTests.join(', ')}`);
    await deps.workspace.applyPatch.invoke({ patch });
    const test = await runCheck('npm test');
    if (test.passed) throw new StepFailed('npm test passes before the change, so the test shows no finding');
    return { testOutput: asData(test.output) };
  });

  const specialistChange = step(workItem.specialist, 'change', async (state) => {
    const reviewComments = state.verdict === 'changes-requested' ? state.comments.map((comment) => `- ${comment}`).join('\n') : 'none';
    const change = await ask(workItem.specialist, SPECIALIST_CHANGE, ChangeSchema, {
      findings,
      files: await files(),
      test_output: state.testOutput,
      review_comments: asData(reviewComments),
    });
    if (change.patch === undefined) return { needsPerson: change.needsPerson };
    await deps.workspace.applyPatch.invoke({ patch: change.patch });
    const test = await runCheck('npm test');
    if (!test.passed) throw new StepFailed(`npm test still fails:\n${test.output}`);
    return { handoffs: change.handoffs ?? [] };
  });

  const testerVerify = step('tester', 'verify', async () => {
    const checks: CheckResult[] = [];
    for (const command of CHECK_COMMANDS) {
      const { passed } = await runCheck(command);
      checks.push({ command, passed });
    }
    const failed = checks.filter((check) => !check.passed).map((check) => check.command);
    if (failed.length > 0) return { checks, failure: { agent: 'tester', step: 'verify', reason: `${failed.join(', ')} failed` } };
    const rerun = await rerunAnalysers(worktree, workItem, deps.rerun);
    if (rerun.remaining.length > 0) return { checks, rerun, failure: { agent: 'tester', step: 'verify', reason: `the rerun still reports ${rerun.remaining.join(', ')}` } };
    return { checks, rerun };
  });

  const reviewerReview = step('reviewer', 'review', async (state) => {
    const review = await ask('reviewer', REVIEWER_REVIEW, ReviewSchema, { findings, diff: asData(await deps.git.diff(worktree)), files: await files() });
    const reviewRounds = state.reviewRounds + 1;
    const reviewed = { verdict: review.verdict, comments: review.comments, reviewRounds };
    if (review.verdict === 'changes-requested' && reviewRounds >= deps.maxReviewRounds) {
      return { ...reviewed, failure: { agent: 'reviewer', step: 'review', reason: `changes requested after ${reviewRounds} review rounds: ${review.comments.join(' ')}` } };
    }
    return reviewed;
  });

  const next = (target: string) => (state: WorkItemState) => (state.failure === undefined && state.needsPerson === undefined ? target : END);

  const graph = new StateGraph(State)
    .addNode('tester.write', testerWrite)
    .addNode('specialist.change', specialistChange)
    .addNode('tester.verify', testerVerify)
    .addNode('reviewer.review', reviewerReview)
    .addEdge(START, 'tester.write')
    .addConditionalEdges('tester.write', next('specialist.change'), ['specialist.change', END])
    .addConditionalEdges('specialist.change', next('tester.verify'), ['tester.verify', END])
    .addConditionalEdges('tester.verify', next('reviewer.review'), ['reviewer.review', END])
    .addConditionalEdges('reviewer.review', (state) => (state.failure === undefined && state.verdict === 'changes-requested' ? 'specialist.change' : END), ['specialist.change', END])
    .compile({ checkpointer: deps.checkpointer });

  // tester.write, then three steps per review round, with room to spare.
  const recursionLimit = 3 * deps.maxReviewRounds + 5;
  const state = await graph.invoke({}, { configurable: { thread_id: `${run}/${workItem.id}` }, recursionLimit });
  if (state.failure !== undefined) return { status: 'failed', failure: state.failure };
  if (state.needsPerson !== undefined) return { status: 'needs-person', reason: state.needsPerson };
  const handoffs = [...new Map(state.handoffs.map((handoff) => [canonicalJson(handoff), handoff])).values()];
  return { status: 'approved', checks: state.checks, rerun: state.rerun, comments: state.comments, reviewRounds: state.reviewRounds, handoffs };
}

// Every path a unified diff names, from its diff --git, ---, +++ and rename lines.
function patchPaths(patch: string): string[] {
  const paths = new Set<string>();
  for (const line of patch.split('\n')) {
    const header = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
    if (header !== null) header.slice(1).forEach((path) => paths.add(path));
    const side = /^(?:---|\+\+\+) (?:[ab]\/)?(.+?)\t?$/.exec(line)?.[1];
    if (side !== undefined && side !== '/dev/null') paths.add(side);
    const rename = /^rename (?:from|to) (.+)$/.exec(line)?.[1];
    if (rename !== undefined) paths.add(rename);
  }
  return [...paths];
}

const isTestPath = (path: string): boolean => /(^|\/)(test|tests|__tests__)\//.test(path) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(path);
