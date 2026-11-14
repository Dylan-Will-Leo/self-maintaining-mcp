import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { AIMessage } from '@langchain/core/messages';
import { z } from 'zod';
import { asData, type Clock } from '../shared/index.js';
import type { GitClient } from './git-client.js';
import type { GitHubClient } from './github-client.js';
import { type Lesson, type LessonsFile, MAX_LESSONS, type MemoryAgent, type MemoryStore, parseLessonsFile, parseMemoryFile, renderLessonsFile } from './memory-store.js';
import { LEARNER_PROPOSE, learnerInstructions } from './prompts.js';
import type { Trace } from './trace.js';
import { DirtyWorkingTree, openWorkspace } from './workspace.js';

export type LearningLoopOptions = {
  readonly minWorkItems: number;  // a review comment recurs once it's on this many work items
  readonly maxAverageReviewRounds: number;  // an analyser whose work items average more is a pattern
  readonly minRejectedRuns: number;  // a lesson loaded only in at least this many runs whose commits were rejected is proposed for removal
  readonly minRejectedWorkItems: number;  // an analyser with this many rejected work items is a pattern
};

export const DEFAULT_LEARNING_OPTIONS: LearningLoopOptions = { minWorkItems: 3, maxAverageReviewRounds: 2, minRejectedRuns: 2, minRejectedWorkItems: 2 };

export type FixtureResult = { readonly fixture: string; readonly passed: boolean; readonly reviewRounds: number };

// Reruns the agent on the fixture work items, loading the given memory.
export type FixtureCheck = (memory: MemoryStore) => Promise<readonly FixtureResult[]>;

export type LearningLoopDeps = {
  readonly traces: readonly Trace[];
  readonly model: BaseChatModel;  // the learner
  readonly memory: MemoryStore;  // the memory agents load now
  readonly check: FixtureCheck;
  readonly repo: string;  // the local checkout of this repo, which holds memory/
  readonly githubRepo: string;
  readonly git: GitClient;
  readonly github: GitHubClient;
  readonly clock: Clock;
  readonly options?: Partial<LearningLoopOptions>;
};

export type Pattern =
  | { readonly kind: 'recurring-comment'; readonly comment: string; readonly sources: readonly string[] }
  | { readonly kind: 'review-rounds'; readonly analyser: string; readonly average: number; readonly sources: readonly string[] }
  // People closed the commits or asked for changes. Their comments and the diff summaries are all the learner has to go on.
  | { readonly kind: 'rejected-commits'; readonly analyser: string; readonly diffSummaries: readonly string[]; readonly comments: readonly string[]; readonly sources: readonly string[] };

export type Proposal =
  | { readonly kind: 'add-lesson'; readonly text: string; readonly sources: readonly string[] }
  | { readonly kind: 'remove-lesson'; readonly lesson: string; readonly reason: string; readonly sources: readonly string[] }
  | { readonly kind: 'rollback'; readonly from: number; readonly to: number; readonly lessons: readonly string[]; readonly reason: string; readonly sources: readonly string[] };

export type DroppedProposal = { readonly proposal: Proposal; readonly reason: string };

export type LearningLoopResult = {
  readonly agent: MemoryAgent;
  readonly patterns: readonly Pattern[];
  readonly kept: readonly Proposal[];
  readonly dropped: readonly DroppedProposal[];
  readonly pullRequest?: string;
};

const ProposalsSchema = z.strictObject({
  lessons: z.array(z.strictObject({ text: z.string().min(1).max(500), sources: z.array(z.string().regex(/^[0-9a-f]{16}$/)).min(1) })),
});

// One work item the agent took part in, from its traces across steps.
type WorkItemView = {
  readonly run: string;
  readonly lessons: number;  // the lessons version the agent loaded
  readonly skill?: number;
  readonly analysers: readonly string[];
  readonly diffSummary?: string;
  readonly reviews: readonly Trace[];
  readonly outcome?: Trace;
};

// collect → find patterns → propose → check → open a PR. Measuring a version change is one more source of proposals.
export async function runLearningLoop(agent: MemoryAgent, deps: LearningLoopDeps): Promise<LearningLoopResult> {
  if (!(await deps.git.isClean(deps.repo))) throw new DirtyWorkingTree(deps.repo);
  const options = { ...DEFAULT_LEARNING_OPTIONS, ...deps.options };
  const lessonsPath = join('memory', 'agents', agent, 'lessons.md');
  const { name, version: lessonsVersion, description, lessons: currentLessons } = parseLessonsFile(lessonsPath, await readFile(join(deps.repo, lessonsPath), 'utf8'));
  const lessonsFile: LessonsFile = { name, version: lessonsVersion, description, lessons: currentLessons };
  const skillPath = join('memory', 'agents', agent, 'SKILL.md');
  const skill = parseMemoryFile(skillPath, await readFile(join(deps.repo, skillPath), 'utf8'));

  const workItems = workItemsOf(agent, deps.traces);
  const current = workItems.filter((w) => w.lessons === lessonsFile.version && w.skill === skill.version);
  const patterns = findPatterns(current, options);
  const rollback = measure(workItems, lessonsFile);
  const rolledBack = new Set(rollback?.kind === 'rollback' ? rollback.lessons : []);
  const removals = rejectedLessons(workItems, lessonsFile.lessons, options).filter((p) => p.kind === 'remove-lesson' && !rolledBack.has(p.lesson));
  const proposed = await propose(agent, patterns, lessonsFile.lessons, deps.model);
  const candidates = [...(rollback === undefined ? [] : [rollback]), ...removals, ...proposed.candidates];
  if (candidates.length === 0) return { agent, patterns, kept: [], dropped: proposed.dropped };

  const version = lessonsFile.version + 1;
  const { kept, dropped } = await checkProposals(candidates, { agent, lessons: lessonsFile.lessons, version, deps });
  const result = { agent, patterns, kept, dropped: [...proposed.dropped, ...dropped] };
  if (kept.length === 0) return result;

  const lessons = applyProposals(lessonsFile.lessons, kept, version);
  const pullRequest = await openMemoryPullRequest({ agent, lessonsPath, file: { ...lessonsFile, version, lessons }, result }, deps);
  return { ...result, pullRequest };
}

function workItemsOf(agent: MemoryAgent, traces: readonly Trace[]): WorkItemView[] {
  const groups = new Map<string, Trace[]>();
  for (const trace of traces) {
    if (trace.workItem === undefined) continue;
    const key = `${trace.run}/${trace.workItem}`;
    groups.set(key, [...(groups.get(key) ?? []), trace]);
  }
  return [...groups.values()].flatMap((group) => {
    const own = group.find((trace) => trace.agent === agent && trace.versions.lessons !== undefined);
    if (own?.versions.lessons === undefined) return [];
    const outcome = group.find((trace) => trace.outcome !== undefined);
    return [
      {
        run: own.run,
        lessons: own.versions.lessons,
        ...(own.versions.skill === undefined ? {} : { skill: own.versions.skill }),
        analysers: Object.keys(own.versions.analyserSkills ?? {}),
        ...(own.diffSummary === undefined ? {} : { diffSummary: own.diffSummary }),
        reviews: group.filter((trace) => trace.step === 'review' && (trace.result === 'approved' || trace.result === 'changes-requested')),
        ...(outcome === undefined ? {} : { outcome }),
      },
    ];
  });
}

// The same comment from the reviewer or from people on enough work items, analysers that take too many review rounds, and
// analysers whose commits people keep rejecting.
function findPatterns(workItems: readonly WorkItemView[], options: LearningLoopOptions): Pattern[] {
  const said = new Map<string, { comment: string; workItems: Set<WorkItemView>; sources: string[] }>();
  const add = (comment: string, workItem: WorkItemView, source: string) => {
    const key = comment.toLowerCase().replace(/\s+/g, ' ').replace(/[.!]+$/, '').trim();
    const entry = said.get(key) ?? { comment, workItems: new Set(), sources: [] };
    entry.workItems.add(workItem);
    if (!entry.sources.includes(source)) entry.sources.push(source);
    said.set(key, entry);
  };
  for (const workItem of workItems) {
    for (const review of workItem.reviews) if (review.result === 'changes-requested') for (const comment of review.comments ?? []) add(comment, workItem, review.id);
    for (const comment of workItem.outcome?.outcome?.comments ?? []) add(comment.body, workItem, workItem.outcome?.id ?? '');
  }
  const comments = [...said.values()].filter((entry) => entry.workItems.size >= options.minWorkItems).map(({ comment, sources }): Pattern => ({ kind: 'recurring-comment', comment, sources }));

  const analysers = [...new Set(workItems.flatMap((w) => w.analysers))].toSorted();
  const rounds = analysers.flatMap((analyser): Pattern[] => {
    const reviewed = workItems.filter((w) => w.analysers.includes(analyser) && w.reviews.length > 0);
    const average = reviewed.reduce((sum, w) => sum + w.reviews.length, 0) / Math.max(reviewed.length, 1);
    return average > options.maxAverageReviewRounds ? [{ kind: 'review-rounds', analyser, average, sources: reviewed.flatMap((w) => w.reviews.map((r) => r.id)) }] : [];
  });
  const rejected = analysers.flatMap((analyser): Pattern[] => {
    const workItemsRejected = workItems.filter((w) => w.analysers.includes(analyser) && isRejected(w));
    if (workItemsRejected.length < options.minRejectedWorkItems) return [];
    return [
      {
        kind: 'rejected-commits',
        analyser,
        diffSummaries: workItemsRejected.flatMap((w) => w.diffSummary ?? []),
        comments: workItemsRejected.flatMap((w) => w.outcome?.outcome?.comments.map((c) => c.body) ?? []),
        sources: workItemsRejected.flatMap((w) => w.outcome?.id ?? []),
      },
    ];
  });
  return [...comments, ...rounds, ...rejected];
}

const isMerged = (workItem: WorkItemView): boolean => workItem.outcome?.outcome?.pr === 'merged';

const isRejected = (workItem: WorkItemView): boolean => workItem.outcome !== undefined && !isMerged(workItem);

// A lesson every run that loaded it had its commits rejected is doing harm, or nothing.
function rejectedLessons(workItems: readonly WorkItemView[], lessons: readonly Lesson[], options: LearningLoopOptions): Proposal[] {
  return lessons.flatMap((lesson): Proposal[] => {
    const loaded = workItems.filter((w) => w.lessons >= lesson.addedIn && w.outcome !== undefined);
    const runs = new Set(loaded.map((w) => w.run));
    if (runs.size < options.minRejectedRuns || loaded.some(isMerged)) return [];
    return [{ kind: 'remove-lesson', lesson: lesson.id, reason: `loaded in ${runs.size} runs, and people rejected every commit from them`, sources: loaded.flatMap((w) => w.outcome?.id ?? []) }];
  });
}

// Compares the current lessons version with the one before it. Rolling back removes the lessons the current version added.
function measure(workItems: readonly WorkItemView[], file: LessonsFile): Proposal | undefined {
  const at = (version: number) => workItems.filter((w) => w.lessons === version && w.outcome !== undefined);
  const [now, before] = [at(file.version), at(file.version - 1)];
  const added = file.lessons.filter((lesson) => lesson.addedIn === file.version).map((lesson) => lesson.id);
  if (now.length === 0 || before.length === 0 || added.length === 0) return undefined;
  const mergeRate = (ws: readonly WorkItemView[]) => ws.filter(isMerged).length / ws.length;
  const reviewRounds = (ws: readonly WorkItemView[]) => ws.reduce((sum, w) => sum + w.reviews.length, 0) / ws.length;
  const worse = [
    ...(mergeRate(now) < mergeRate(before) ? [`merge rate ${percent(mergeRate(now))} at version ${file.version}, against ${percent(mergeRate(before))} at version ${file.version - 1}`] : []),
    ...(reviewRounds(now) > reviewRounds(before) ? [`${reviewRounds(now).toFixed(1)} review rounds per work item, against ${reviewRounds(before).toFixed(1)}`] : []),
  ];
  if (worse.length === 0) return undefined;
  return { kind: 'rollback', from: file.version, to: file.version - 1, lessons: added, reason: worse.join('; '), sources: now.flatMap((w) => w.outcome?.id ?? []) };
}

const percent = (rate: number): string => `${Math.round(rate * 100)}%`;

async function propose(agent: MemoryAgent, patterns: readonly Pattern[], lessons: readonly Lesson[], model: BaseChatModel): Promise<{ candidates: Proposal[]; dropped: DroppedProposal[] }> {
  if (patterns.length === 0) return { candidates: [], dropped: [] };
  const messages = await LEARNER_PROPOSE.template.formatMessages({
    instructions: learnerInstructions(LEARNER_PROPOSE),
    agent: asData(agent),
    patterns: asData(JSON.stringify(patterns, null, 2)),
    lessons: asData(JSON.stringify(lessons.map((lesson) => lesson.text), null, 2)),
  });
  const { raw } = await model.withStructuredOutput(ProposalsSchema, { name: 'learner-propose', method: 'functionCalling', includeRaw: true }).invoke(messages);
  const parsed = ProposalsSchema.safeParse(AIMessage.isInstance(raw) ? raw.tool_calls?.[0]?.args : undefined);
  if (!parsed.success) throw new Error(`the learner's output is invalid: ${z.prettifyError(parsed.error)}`);

  const known = new Set(patterns.flatMap((pattern) => pattern.sources));
  const candidates: Proposal[] = [];
  const dropped: DroppedProposal[] = [];
  for (const { text, sources } of parsed.data.lessons) {
    const proposal: Proposal = { kind: 'add-lesson', text, sources };
    const unknown = sources.filter((source) => !known.has(source));
    if (unknown.length > 0) dropped.push({ proposal, reason: `it cites traces no pattern holds: ${unknown.join(', ')}` });
    else candidates.push(proposal);
  }
  return { candidates, dropped };
}

type CheckRequest = { readonly agent: MemoryAgent; readonly lessons: readonly Lesson[]; readonly version: number; readonly deps: LearningLoopDeps };

// Each proposal is checked alone against the memory agents load now. One that fails a fixture, or needs more review rounds, is dropped.
async function checkProposals(proposals: readonly Proposal[], { agent, lessons, version, deps }: CheckRequest): Promise<{ kept: Proposal[]; dropped: DroppedProposal[] }> {
  const baseline = await deps.check(deps.memory);
  const kept: Proposal[] = [];
  const dropped: DroppedProposal[] = [];
  for (const proposal of proposals) {
    const results = await deps.check(withLessons(deps.memory, agent, applyProposals(lessons, [proposal], version), version));
    const reason = results.flatMap((result) => {
      const before = baseline.find((b) => b.fixture === result.fixture);
      if (before?.passed === true && !result.passed) return [`fixture ${result.fixture} fails with it`];
      if (before !== undefined && result.reviewRounds > before.reviewRounds) return [`fixture ${result.fixture} needs ${result.reviewRounds} review rounds with it, not ${before.reviewRounds}`];
      return [];
    });
    if (reason.length === 0) kept.push(proposal);
    else dropped.push({ proposal, reason: reason.join('; ') });
  }
  return { kept, dropped };
}

const withLessons = (store: MemoryStore, agent: MemoryAgent, lessons: readonly Lesson[], version: number): MemoryStore => ({
  load: async (loading, server, analyser) => {
    const memory = await store.load(loading, server, analyser);
    return loading === agent ? { ...memory, lessons, versions: { ...memory.versions, lessons: version } } : memory;
  },
});

// Removes what a removal or rollback names, then adds new lessons. At the cap, a new lesson replaces the one with the fewest sources.
function applyProposals(lessons: readonly Lesson[], proposals: readonly Proposal[], version: number): Lesson[] {
  const removed = new Set(proposals.flatMap((p) => (p.kind === 'remove-lesson' ? [p.lesson] : p.kind === 'rollback' ? p.lessons : [])));
  const result = lessons.filter((lesson) => !removed.has(lesson.id));
  for (const proposal of proposals) {
    if (proposal.kind !== 'add-lesson') continue;
    if (result.length >= MAX_LESSONS) {
      const weakest = result.reduce((weak, lesson) => (lesson.sources.length < weak.sources.length ? lesson : weak));
      result.splice(result.indexOf(weakest), 1);
    }
    result.push({ id: `lesson-${createHash('sha256').update(proposal.text).digest('hex').slice(0, 8)}`, text: proposal.text, sources: [...proposal.sources], addedIn: version });
  }
  return result;
}

type MemoryPullRequest = { readonly agent: MemoryAgent; readonly lessonsPath: string; readonly file: LessonsFile; readonly result: Omit<LearningLoopResult, 'pullRequest'> };

// The loop never writes memory/ in place: it commits on its own branch, in a worktree, and a person merges the PR.
async function openMemoryPullRequest({ agent, lessonsPath, file, result }: MemoryPullRequest, deps: LearningLoopDeps): Promise<string> {
  const { worktree, branch, base } = await openWorkspace({ repo: deps.repo, branch: `learning-loop/${agent}-${deps.clock().toISOString().slice(0, 10)}` }, deps);
  let committed = false;
  try {
    await writeFile(join(worktree, lessonsPath), renderLessonsFile(file), 'utf8');
    await deps.git.commit(worktree, `memory(${agent}): lessons version ${file.version}\n\n${result.kept.map(proposalLine).join('\n')}\n`);
    committed = true;
    await deps.git.push(worktree, branch);
  } finally {
    await deps.git.removeWorktree(deps.repo, worktree);
    // A branch with a commit is kept even when pushing fails, so no proposal is lost.
    if (!committed) await deps.git.deleteBranch(deps.repo, branch);
  }
  return deps.github.openPullRequest({ repo: deps.githubRepo, base, branch, title: `memory(${agent}): ${result.kept.length} ${result.kept.length === 1 ? 'proposal' : 'proposals'} from the learning loop`, body: renderBody(result) });
}

const cited = (sources: readonly string[]): string => `Sources: ${sources.map((s) => `\`${s}\``).join(', ')}`;

function proposalLine(proposal: Proposal): string {
  switch (proposal.kind) {
    case 'add-lesson':
      return `- Add lesson: ${proposal.text} ${cited(proposal.sources)}`;
    case 'remove-lesson':
      return `- Remove lesson \`${proposal.lesson}\`: ${proposal.reason}. ${cited(proposal.sources)}`;
    case 'rollback':
      return `- Roll lessons back from version ${proposal.from} to ${proposal.to}, removing ${proposal.lessons.map((id) => `\`${id}\``).join(', ')}: ${proposal.reason}. ${cited(proposal.sources)}`;
  }
}

function patternLine(pattern: Pattern): string {
  switch (pattern.kind) {
    case 'recurring-comment':
      return `- Recurring comment: ${pattern.comment}`;
    case 'review-rounds':
      return `- \`${pattern.analyser}\` averages ${pattern.average.toFixed(1)} review rounds`;
    case 'rejected-commits':
      return `- People rejected ${pattern.sources.length} \`${pattern.analyser}\` commits`;
  }
}

function renderBody({ agent, patterns, kept, dropped }: Omit<LearningLoopResult, 'pullRequest'>): string {
  return [
    `The learning loop's proposals for \`${agent}\`'s memory, from its traces and PR outcomes. Each was checked on the fixture work items. Review each before merging: the agent loads them on its next run.`,
    '',
    '## Proposed',
    '',
    ...kept.map(proposalLine),
    ...(dropped.length === 0 ? [] : ['', '## Dropped', '', ...dropped.map(({ proposal, reason }) => `${proposalLine(proposal)} Dropped: ${reason}.`)]),
    ...(patterns.length === 0 ? [] : ['', '## Patterns found', '', ...patterns.map(patternLine)]),
  ].join('\n') + '\n';
}
