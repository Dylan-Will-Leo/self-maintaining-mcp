import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { Annotation, type BaseCheckpointSaver, END, START, StateGraph } from '@langchain/langgraph';
import { z } from 'zod';
import { asData, canonicalJson, errorReason, TargetSchema } from '../shared/index.js';
import { type RunSpend, tokenUsage } from './budget.js';
import type { GitClient } from './git-client.js';
import type { WorkItem } from './intake.js';
import type { MemoryAgent, MemoryStore } from './memory-store.js';
import { type AgentPrompt, loadInstructions, REVIEWER_REVIEW, SPECIALIST_CHANGE, TESTER_WRITE } from './prompts.js';
import { API_SNAPSHOT_FILE, isTestPath } from './repo-config.js';
import { type RerunDeps, type RerunResult, rerunAnalysers } from './rerun.js';
import { isApiSpecialist, isRoutedAnalyserName, SPECIALIST_NAMES } from './routing.js';
import type { WorkspaceTools } from './tools.js';
import { hashArgs, summarizeDiff, type ToolCall, type Trace, type Tracer } from './trace.js';
import type { WorkHistory } from './work-history.js';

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
  readonly trace: Tracer;
  readonly history?: WorkHistory;
};

export type ReviewCommentRequest = { readonly id: number; readonly path: string; readonly body: string };

// reviewComment: set on a revision, the maintainer's comment it answers.
export type WorkItemRequest = { readonly run: string; readonly server: string; readonly worktree: string; readonly workItem: WorkItem; readonly reviewComment?: ReviewCommentRequest };

// One object rather than a union, since a function call's parameters must be an object.
const TestSchema = z
  .strictObject({
    patch: z.string().min(1).optional(),
    needsPerson: z.string().min(1).optional(),  // why no test can show the findings
  })
  .refine((test) => (test.patch === undefined) !== (test.needsPerson === undefined), { message: 'return either patch or needsPerson' });

const ChangeSchema = z
  .strictObject({
    patch: z.string().min(1).optional(),
    handoffs: z.array(HandoffSchema).optional(),
    needsPerson: z.string().min(1).optional(),  // why the fix isn't safe to automate
  })
  .refine((change) => (change.patch === undefined) !== (change.needsPerson === undefined), { message: 'return either patch or needsPerson' })
  .refine((change) => change.needsPerson === undefined || change.handoffs === undefined, { message: 'needsPerson takes no handoffs' });

const ReviewSchema = z.strictObject({ verdict: z.enum(['approve', 'changes-requested', 'question']), comments: z.array(z.string().min(1)) });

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

// What one step did, for its trace: filled in as the step calls tools and loads memory.
type StepRecord = { readonly toolCalls: ToolCall[]; versions: Trace['versions']; diffSummary?: string; costUsd?: number };

// tester.write → specialist.change → tester.verify → reviewer.review, and back to specialist.change while the reviewer
// requests changes and review rounds are left. A failed step, or a specialist that says it needs a person, ends the graph.
export async function runWorkItem({ run, server, worktree, workItem, reviewComment }: WorkItemRequest, deps: WorkItemDeps): Promise<WorkItemResult> {
  const analysers = [...new Set(workItem.findings.flatMap((f) => (isRoutedAnalyserName(f.analyser) ? [f.analyser] : [])))];
  const findings = asData(JSON.stringify(workItem.handoff === undefined ? workItem.findings : { handoff: workItem.handoff, findings: workItem.findings }, null, 2));
  const newSpec = isApiSpecialist(workItem.specialist) && deps.rerun.api !== undefined ? asData(deps.rerun.api.spec.trim()) : 'none';
  const comment = reviewComment === undefined ? 'none' : asData(`${reviewComment.path}\n${reviewComment.body}`);

  const toolsFor = ({ toolCalls }: StepRecord) => {
    const record = async (tool: string, args: object, call: () => Promise<string>): Promise<string> => {
      try {
        const output = await call();
        toolCalls.push({ tool, argsHash: hashArgs(args), ok: true });
        return output;
      } catch (error) {
        toolCalls.push({ tool, argsHash: hashArgs(args), ok: false });
        throw error;
      }
    };
    const { readFile, applyPatch, runCommand } = deps.workspace;
    return {
      readFile: (args: { path: string }) => record(readFile.name, args, () => readFile.invoke(args)),
      applyPatch: (args: { patch: string }) => record(applyPatch.name, args, () => applyPatch.invoke(args)),
      runCommand: (args: { command: CheckResult['command'] }) => record(runCommand.name, args, () => runCommand.invoke(args)),
    };
  };

  const ask = async <T>(record: StepRecord, agent: MemoryAgent, prompt: AgentPrompt, schema: z.ZodType<T>, data: Readonly<Record<string, string>>): Promise<T> => {
    deps.budget.assertCanCall();
    const { instructions, versions } = await loadInstructions(prompt, deps.memory, { agent, server, analysers });
    record.versions = versions;
    const messages: BaseMessage[] = await prompt.template.formatMessages({ instructions, ...data });
    const { raw } = await deps.models[agent].withStructuredOutput(schema, { name: `${agent}-${prompt.step}`, method: 'functionCalling', includeRaw: true }).invoke(messages);
    record.costUsd = (record.costUsd ?? 0) + deps.budget.charge(agent, workItem.id, tokenUsage(raw));
    // The tool call's own arguments, so a schema error names the field the model got wrong.
    const parsed = schema.safeParse(AIMessage.isInstance(raw) ? raw.tool_calls?.[0]?.args : undefined);
    if (!parsed.success) throw new StepFailed(`invalid output: ${z.prettifyError(parsed.error)}`);
    return parsed.data;
  };

  const runCheck = async (record: StepRecord, command: CheckResult['command']) => {
    const output = await toolsFor(record).runCommand({ command });
    return { command, passed: /^exit code 0(\n|$)/.test(output), output };
  };

  const applyPatch = async (record: StepRecord, patch: string) => {
    if (patchPaths(patch).includes(API_SNAPSHOT_FILE)) throw new StepFailed(`${API_SNAPSHOT_FILE} is the API spec, which only the orchestrator moves`);
    await toolsFor(record).applyPatch({ patch });
    record.diffSummary = summarizeDiff(patch);
  };

  const files = async (record: StepRecord): Promise<string> => {
    const paths = await deps.git.listFiles(worktree);
    const { readFile } = toolsFor(record);
    const contents = await Promise.all(paths.map(async (path) => ({ path, text: await readFile({ path }) })));
    return asData(contents.filter(({ text }) => !text.includes('\0')).map(({ path, text }) => `--- ${path} ---\n${text}`).join('\n'));
  };

  // Runs one step and writes its trace, whether it passed or failed.
  const step =
    (agent: MemoryAgent, name: string, body: (state: WorkItemState, record: StepRecord) => Promise<Partial<WorkItemState>>) =>
    async (state: WorkItemState): Promise<Partial<WorkItemState>> => {
      const record: StepRecord = { toolCalls: [], versions: {} };
      let update: Partial<WorkItemState>;
      try {
        update = await body(state, record);
      } catch (error) {
        update = { failure: { agent, step: name, reason: errorReason(error) } };
      }
      const { checks, rerun } = update;
      await deps.trace({
        workItem: workItem.id,
        agent,
        step: name,
        versions: record.versions,
        toolCalls: record.toolCalls,
        ...(record.diffSummary === undefined ? {} : { diffSummary: record.diffSummary }),
        ...(record.costUsd === undefined ? {} : { costUsd: record.costUsd }),
        ...(checks === undefined ? {} : { checks }),
        ...(rerun === undefined ? {} : { rerun }),
        ...(update.verdict === undefined || update.comments === undefined ? {} : { comments: update.comments }),
        result: stepResult(update),
      });
      return update;
    };

  const testerWrite = step('tester', 'write', async (_, record) => {
    const { patch, needsPerson } = await ask(record, 'tester', TESTER_WRITE, TestSchema, { findings, files: await files(record), new_spec: newSpec, review_comment: comment });
    if (patch === undefined) return { needsPerson };
    const notTests = patchPaths(patch).filter((path) => !isTestPath(path));
    if (notTests.length > 0) throw new StepFailed(`the tester may change only test files, not ${notTests.join(', ')}`);
    await applyPatch(record, patch);
    const test = await runCheck(record, 'npm test');
    if (test.passed) throw new StepFailed('npm test passes before the change, so the test shows no finding');
    return { testOutput: asData(test.output) };
  });

  // The past work items most like this one across its analysers, without the run and work item ids, which mean nothing to the agent.
  const similarWork = async (): Promise<string> => {
    const { history } = deps;
    if (history === undefined) return 'none';
    const text = workItemSummary(workItem);
    const found = (await Promise.all(analysers.map((analyser) => history.findSimilar({ analyser, text })))).flat();
    const top = [...new Map(found.toSorted((a, b) => b.similarity - a.similarity).map((item) => [`${item.run}/${item.workItem}`, item])).values()].slice(0, SIMILAR_WORK_LIMIT);
    const shown = top.map(({ specialist, analysers: of, target, summary, status, diffSummary, reviewRounds, pr }) => ({ specialist, analysers: of, target, summary, status, diffSummary, reviewRounds, pr }));
    return shown.length === 0 ? 'none' : JSON.stringify(shown, null, 2);
  };

  const specialistChange = step(workItem.specialist, 'change', async (state, record) => {
    const reviewComments = state.verdict === 'changes-requested' ? state.comments.map((comment) => `- ${comment}`).join('\n') : 'none';
    const change = await ask(record, workItem.specialist, SPECIALIST_CHANGE, ChangeSchema, {
      findings,
      files: await files(record),
      new_spec: newSpec,
      test_output: state.testOutput,
      review_comments: asData(reviewComments),
      review_comment: comment,
      similar_work: asData(await similarWork()),
    });
    if (change.patch === undefined) return { needsPerson: change.needsPerson };
    await applyPatch(record, change.patch);
    const test = await runCheck(record, 'npm test');
    if (!test.passed) throw new StepFailed(`npm test still fails:\n${test.output}`);
    return { handoffs: change.handoffs ?? [] };
  });

  const testerVerify = step('tester', 'verify', async (_, record) => {
    const checks: CheckResult[] = [];
    for (const command of CHECK_COMMANDS) {
      const { passed } = await runCheck(record, command);
      checks.push({ command, passed });
    }
    const failed = checks.filter((check) => !check.passed).map((check) => check.command);
    if (failed.length > 0) return { checks, failure: { agent: 'tester', step: 'verify', reason: `${failed.join(', ')} failed` } };
    const rerun = await rerunAnalysers(worktree, workItem, deps.rerun);
    if (rerun.remaining.length > 0) return { checks, rerun, failure: { agent: 'tester', step: 'verify', reason: `the rerun still reports ${rerun.remaining.join(', ')}` } };
    return { checks, rerun };
  });

  const reviewerReview = step('reviewer', 'review', async (state, record) => {
    const diff = await deps.git.diff(worktree);
    record.diffSummary = summarizeDiff(diff);
    const review = await ask(record, 'reviewer', REVIEWER_REVIEW, ReviewSchema, { findings, diff: asData(diff), files: await files(record), review_comment: comment });
    const reviewRounds = state.reviewRounds + 1;
    if (review.verdict === 'question') {
      if (reviewComment === undefined) throw new StepFailed('verdict question is only for a revision');
      return { comments: review.comments, reviewRounds, needsPerson: `the reviewer judges the review comment a question, not a change request: ${review.comments.join(' ')}` };
    }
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

const SIMILAR_WORK_LIMIT = 3;

/** What a work item is about, for the work history: its analysers, target and finding titles. Never evidence, which can quote source. */
export function workItemSummary({ findings, target, handoff }: WorkItem): string {
  const analysers = [...new Set(findings.map((f) => f.analyser))].join(', ');
  const about = handoff === undefined ? findings.map((f) => f.title).join(' ') : handoff.reason;
  return `${analysers === '' ? 'follow-up' : analysers} on ${target.kind} ${target.name}: ${about}`;
}

// A review's verdict, even on the last round where changes requested fail the step.
function stepResult(update: Partial<WorkItemState>): NonNullable<Trace['result']> {
  if (update.verdict !== undefined) return update.verdict === 'approve' ? 'approved' : 'changes-requested';
  if (update.failure !== undefined) return 'failed';
  return update.needsPerson === undefined ? 'passed' : 'needs-person';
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
