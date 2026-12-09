import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { AIMessage } from '@langchain/core/messages';
import { z } from 'zod';
import { asData, type Clock, redactSecrets, type SecretRules } from '../shared/index.js';
import type { GitClient } from './git-client.js';
import type { GitHubClient } from './github-client.js';
import {
  type ExampleFile,
  InvalidMemoryFile,
  isOneSegment,
  type Lesson,
  type LessonsFile,
  MAX_LESSONS,
  type MemoryAgent,
  MemoryAgentSchema,
  type MemoryFile,
  type MemoryStore,
  parseExampleFile,
  parseLessonsFile,
  parseMemoryFile,
  renderExampleFile,
  renderLessonsFile,
  renderServerMemoryFile,
} from './memory-store.js';
import { LEARNER_PROMOTE, LEARNER_PROPOSE, LEARNER_SERVER_ENTRY, learnerInstructions } from './prompts.js';
import { isRoutedAnalyserName, SPECIALIST_NAMES } from './routing.js';
import { type AgentScore, renderScorecard, scoreAgents } from './scorecard.js';
import type { Trace } from './trace.js';
import { DirtyWorkingTree, openWorkspace } from './workspace.js';

export type LearningLoopOptions = {
  readonly minWorkItems: number;  // a review comment recurs once it's on this many work items
  readonly maxAverageReviewRounds: number;  // an analyser whose work items average more is a pattern
  readonly minRejectedRuns: number;  // a lesson loaded only in at least this many runs whose commits were rejected is proposed for removal
  readonly minRejectedWorkItems: number;  // an analyser with this many rejected work items is a pattern
  readonly promoteMinSources: number;  // a lesson citing this many traces, all on one analyser, is proposed for that analyser's skill
  readonly promoteMinVersions: number;  // once it has survived this many lessons versions
};

export const DEFAULT_LEARNING_OPTIONS: LearningLoopOptions = { minWorkItems: 3, maxAverageReviewRounds: 2, minRejectedRuns: 2, minRejectedWorkItems: 2, promoteMinSources: 5, promoteMinVersions: 3 };

// A diff longer than this gives no worked example, so an example stays small in the specialist's context.
export const MAX_EXAMPLE_DIFF_LINES = 200;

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
  readonly examples?: ExampleDeps;  // without it, the loop proposes no worked examples
};

// serverRepos: the local checkout of each MCP server the traces come from, by server name. Each holds that server's commits.
export type ExampleDeps = { readonly serverRepos: ReadonlyMap<string, string>; readonly rules: SecretRules };

export type Pattern =
  // server: set when every work item with the comment is on that one server, so it becomes a server entry, not a lesson.
  | { readonly kind: 'recurring-comment'; readonly comment: string; readonly server?: string; readonly sources: readonly string[] }
  | { readonly kind: 'review-rounds'; readonly analyser: string; readonly average: number; readonly sources: readonly string[] }
  // People closed the commits or asked for changes. Their comments and the diff summaries are all the learner has to go on.
  | { readonly kind: 'rejected-commits'; readonly analyser: string; readonly diffSummaries: readonly string[]; readonly comments: readonly string[]; readonly sources: readonly string[] };

export type Proposal =
  | { readonly kind: 'add-lesson'; readonly text: string; readonly sources: readonly string[] }
  | { readonly kind: 'remove-lesson'; readonly lesson: string; readonly reason: string; readonly sources: readonly string[] }
  | { readonly kind: 'rollback'; readonly from: number; readonly to: number; readonly lessons: readonly string[]; readonly reason: string; readonly sources: readonly string[] }
  // title: the commit's subject. body: the example file's body, redacted.
  | { readonly kind: 'add-example'; readonly analyser: string; readonly workItem: string; readonly title: string; readonly body: string; readonly sources: readonly string[] }
  // Moves a lesson into the analyser skill, skills/<analyser>.md. skill: the whole new skill file, as the learner wrote it.
  | { readonly kind: 'promote-lesson'; readonly lesson: string; readonly text: string; readonly analyser: string; readonly skill: string; readonly sources: readonly string[] }
  // Adds memory/servers/<server>/<slug>.md and its INDEX.md line. Not fixture checked: the fixtures are other servers.
  | { readonly kind: 'add-server-entry'; readonly server: string; readonly title: string; readonly description: string; readonly text: string; readonly agents: readonly string[]; readonly sources: readonly string[] };

export type DroppedProposal = { readonly proposal: Proposal; readonly reason: string };

export type LearningLoopResult = {
  readonly agent: MemoryAgent;
  readonly scores: readonly AgentScore[];  // the agent's, at the current lessons version and the one before
  readonly patterns: readonly Pattern[];
  readonly kept: readonly Proposal[];
  readonly dropped: readonly DroppedProposal[];
  readonly pullRequest?: string;
};

const ProposalsSchema = z.strictObject({
  lessons: z.array(z.strictObject({ text: z.string().min(1).max(500), sources: z.array(z.string().regex(/^[0-9a-f]{16}$/)).min(1) })),
});

const PromotionSchema = z.strictObject({ skill: z.string().min(1).max(50_000) });

// A title becomes an INDEX.md link text, so it holds no ] and no line break.
const ServerEntriesSchema = z.strictObject({
  entries: z.array(
    z.strictObject({
      title: z.string().min(1).max(80).regex(/^[^\]\r\n]+$/),
      description: z.string().min(1).max(200).regex(/^[^\r\n]+$/),
      text: z.string().min(1).max(1000),
      agents: z.array(z.string()).min(1),
      sources: z.array(z.string().regex(/^[0-9a-f]{16}$/)).min(1),
    }),
  ),
});

// One work item the agent took part in, from its traces across steps.
type WorkItemView = {
  readonly run: string;
  readonly workItem: string;
  readonly lessons: number;  // the lessons version the agent loaded
  readonly skill?: number;
  readonly server?: string;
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
  const scores = scoreAgents(deps.traces).filter((score) => score.agent === agent && score.lessonsVersion >= lessonsFile.version - 1 && score.lessonsVersion <= lessonsFile.version);
  const rollback = measure(workItems, scores, lessonsFile);
  const rolledBack = new Set(rollback?.kind === 'rollback' ? rollback.lessons : []);
  const removals = rejectedLessons(workItems, lessonsFile.lessons, options).filter((p) => p.kind === 'remove-lesson' && !rolledBack.has(p.lesson));
  const leaving = new Set([...rolledBack, ...removals.flatMap((p) => (p.kind === 'remove-lesson' ? [p.lesson] : []))]);
  const proposed = await propose(agent, patterns.filter((pattern) => !isServerPattern(pattern)), lessonsFile.lessons, deps.model);
  const examples = await proposeExamples(agent, workItems, deps);
  const promotions = await proposePromotions(agent, workItems, { ...lessonsFile, lessons: lessonsFile.lessons.filter((lesson) => !leaving.has(lesson.id)) }, options, deps);
  const entries = await proposeServerEntries(agent, patterns, workItems, options, deps);
  const candidates = [...(rollback === undefined ? [] : [rollback]), ...removals, ...proposed.candidates, ...examples.candidates, ...promotions.candidates];
  const notProposed = [...proposed.dropped, ...examples.dropped, ...promotions.dropped, ...entries.dropped];
  if (candidates.length === 0 && entries.candidates.length === 0) return { agent, scores, patterns, kept: [], dropped: notProposed };

  const version = lessonsFile.version + 1;
  const checked = candidates.length === 0 ? { kept: [], dropped: [] } : await checkProposals(candidates, { agent, lessons: lessonsFile.lessons, version, deps });
  const kept = [...checked.kept, ...entries.candidates];
  const result = { agent, scores, patterns, kept, dropped: [...notProposed, ...checked.dropped] };
  if (kept.length === 0) return result;

  const lessonsChanged = kept.some((proposal) => LESSON_KINDS.has(proposal.kind));
  const lessons = lessonsChanged ? { path: lessonsPath, file: { ...lessonsFile, version, lessons: applyProposals(lessonsFile.lessons, kept, version) } } : undefined;
  const pullRequest = await openMemoryPullRequest({ agent, lessons, result }, deps);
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
        workItem: own.workItem ?? '',
        lessons: own.versions.lessons,
        ...(own.versions.skill === undefined ? {} : { skill: own.versions.skill }),
        ...(own.server === undefined ? {} : { server: own.server }),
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
  const comments = [...said.values()]
    .filter((entry) => entry.workItems.size >= options.minWorkItems)
    .map(({ comment, workItems: seenOn, sources }): Pattern => {
      const [server, ...others] = new Set([...seenOn].map((w) => w.server));
      return { kind: 'recurring-comment', comment, ...(server === undefined || others.length > 0 ? {} : { server }), sources };
    });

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

const isServerPattern = (pattern: Pattern): boolean => pattern.kind === 'recurring-comment' && pattern.server !== undefined;

const LESSON_KINDS: ReadonlySet<Proposal['kind']> = new Set(['add-lesson', 'remove-lesson', 'rollback', 'promote-lesson']);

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
// The scorecard's numbers at the current lessons version against the one before, over every skill version.
function measure(workItems: readonly WorkItemView[], scores: readonly AgentScore[], file: LessonsFile): Proposal | undefined {
  const at = (version: number) => {
    const rows = scores.filter((score) => score.lessonsVersion === version);
    const sum = (count: (score: AgentScore) => number) => rows.reduce((total, score) => total + count(score), 0);
    return { closed: sum((s) => s.closed), merged: sum((s) => s.merged), committed: sum((s) => s.committed), reviewRounds: sum((s) => s.meanReviewRounds * s.committed) };
  };
  const [now, before] = [at(file.version), at(file.version - 1)];
  const added = file.lessons.filter((lesson) => lesson.addedIn === file.version).map((lesson) => lesson.id);
  if (now.closed === 0 || before.closed === 0 || added.length === 0) return undefined;
  const mergeRate = (counts: typeof now) => counts.merged / counts.closed;
  const reviewRounds = (counts: typeof now) => counts.reviewRounds / counts.committed;
  const worse = [
    ...(mergeRate(now) < mergeRate(before) ? [`merge rate ${percent(mergeRate(now))} at version ${file.version}, against ${percent(mergeRate(before))} at version ${file.version - 1}`] : []),
    ...(reviewRounds(now) > reviewRounds(before) ? [`${reviewRounds(now).toFixed(1)} review rounds per work item, against ${reviewRounds(before).toFixed(1)}`] : []),
  ];
  if (worse.length === 0) return undefined;
  const sources = workItems.filter((w) => w.lessons === file.version).flatMap((w) => w.outcome?.id ?? []);
  return { kind: 'rollback', from: file.version, to: file.version - 1, lessons: added, reason: worse.join('; '), sources };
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

// Approved in the first review round, then merged with no comment from people.
const isCleanMerge = (workItem: WorkItemView): boolean =>
  isMerged(workItem) && workItem.outcome?.outcome?.comments.length === 0 && workItem.reviews.length === 1 && workItem.reviews[0]?.result === 'approved';

const isSpecialist = (agent: MemoryAgent): boolean => (SPECIALIST_NAMES as readonly string[]).includes(agent);

const examplePath = (agent: MemoryAgent, analyser: string): string => join('memory', 'agents', agent, 'examples', `${analyser}.md`);

async function readIfFound(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

async function readExample(repo: string, agent: MemoryAgent, analyser: string): Promise<ExampleFile | undefined> {
  const path = examplePath(agent, analyser);
  const text = await readIfFound(join(repo, path));
  return text === undefined ? undefined : parseExampleFile(path, text);
}

// The newest clean merge for each analyser the agent fixed. A diff over the cap gives no example, and neither does the work
// item the current example already comes from. A commit no checkout holds, as in a shallow clone, is dropped with the reason.
async function proposeExamples(agent: MemoryAgent, workItems: readonly WorkItemView[], deps: LearningLoopDeps): Promise<{ candidates: Proposal[]; dropped: DroppedProposal[] }> {
  const { examples } = deps;
  if (examples === undefined || !isSpecialist(agent)) return { candidates: [], dropped: [] };
  const analysers = [...new Set(workItems.flatMap((w) => w.analysers))].filter(isRoutedAnalyserName).toSorted();
  const results = await Promise.all(
    analysers.map(async (analyser): Promise<{ proposal: Proposal; reason?: string } | undefined> => {
      const [newest] = workItems.filter((w) => w.analysers.includes(analyser) && isCleanMerge(w)).toSorted((a, b) => (b.outcome?.ts ?? '').localeCompare(a.outcome?.ts ?? ''));
      const outcome = newest?.outcome;
      if (newest === undefined || outcome?.commit === undefined) return undefined;
      const sources = [outcome.id];
      if ((await readExample(deps.repo, agent, analyser))?.sources.join() === sources.join()) return undefined;
      const unshown: Proposal = { kind: 'add-example', analyser, workItem: newest.workItem, title: outcome.commit, body: '', sources };
      const server = newest.server ?? 'an unnamed server';
      const serverRepo = newest.server === undefined ? undefined : examples.serverRepos.get(newest.server);
      if (serverRepo === undefined) return { proposal: unshown, reason: `no checkout of ${server} was given` };
      const shown = await deps.git.show(serverRepo, outcome.commit);
      if (shown === undefined) return { proposal: unshown, reason: `commit ${outcome.commit} is not in the checkout of ${server}` };
      if (shown.diff.split('\n').length > MAX_EXAMPLE_DIFF_LINES) return undefined;
      const message = redactSecrets(shown.message, examples.rules);
      const title = message.split('\n')[0]?.trim() || 'A merged change';
      return { proposal: { kind: 'add-example', analyser, workItem: newest.workItem, title, body: exampleBody(analyser, message, redactSecrets(shown.diff, examples.rules)), sources } };
    }),
  );
  const candidates: Proposal[] = [];
  const dropped: DroppedProposal[] = [];
  for (const result of results) {
    if (result === undefined) continue;
    if (result.reason === undefined) candidates.push(result.proposal);
    else dropped.push({ proposal: result.proposal, reason: result.reason });
  }
  return { candidates, dropped };
}

// A fence longer than any run of backticks in the text, so a diff that holds one can't close it.
function fenced(language: string, text: string): string {
  const fence = '`'.repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map((run) => run.length + 1)));
  return `${fence}${language}\n${text}\n${fence}`;
}

const exampleBody = (analyser: string, message: string, diff: string): string =>
  [`A change people merged with no review comments, for \`${analyser}\` findings.`, '', '## Commit message', '', fenced('text', message), '', '## Diff', '', fenced('diff', diff), ''].join('\n');

const analyserSkillPath = (agent: MemoryAgent, analyser: string): string => join('memory', 'agents', agent, 'skills', `${analyser}.md`);

// A lesson that has held for several versions, and whose sources are all work items on one analyser, belongs in that
// analyser's skill, which only that analyser loads and which isn't capped. One promotion per analyser per run, the lesson
// with the most sources first, since each rewrites the same file.
async function proposePromotions(agent: MemoryAgent, workItems: readonly WorkItemView[], file: LessonsFile, options: LearningLoopOptions, deps: LearningLoopDeps): Promise<{ candidates: Proposal[]; dropped: DroppedProposal[] }> {
  const analysersOf = new Map<string, readonly string[]>();
  for (const workItem of workItems) for (const trace of [...workItem.reviews, ...(workItem.outcome === undefined ? [] : [workItem.outcome])]) analysersOf.set(trace.id, workItem.analysers);

  const candidates: Proposal[] = [];
  const dropped: DroppedProposal[] = [];
  const promoted = new Set<string>();
  const eligible = file.lessons.filter((lesson) => lesson.sources.length >= options.promoteMinSources && file.version - lesson.addedIn >= options.promoteMinVersions);
  for (const lesson of eligible.toSorted((a, b) => b.sources.length - a.sources.length)) {
    const analysers = lesson.sources.map((source) => analysersOf.get(source));
    if (analysers.some((a) => a === undefined)) continue;
    const [analyser, ...others] = new Set(analysers.flatMap((a) => a ?? []));
    if (analyser === undefined || others.length > 0 || !isRoutedAnalyserName(analyser) || promoted.has(analyser)) continue;
    const path = analyserSkillPath(agent, analyser);
    const current = await readIfFound(join(deps.repo, path));
    if (current === undefined) continue;
    promoted.add(analyser);

    const { skill, problem } = await promote(agent, analyser, lesson, current, deps.model);
    const proposal: Proposal = { kind: 'promote-lesson', lesson: lesson.id, text: lesson.text, analyser, skill, sources: lesson.sources };
    const reason = problem ?? skillChangeProblem(path, parseMemoryFile(path, current), skill);
    if (reason === undefined) candidates.push(proposal);
    else dropped.push({ proposal, reason });
  }
  return { candidates, dropped };
}

async function promote(agent: MemoryAgent, analyser: string, lesson: Lesson, skill: string, model: BaseChatModel): Promise<{ skill: string; problem?: string }> {
  const messages = await LEARNER_PROMOTE.template.formatMessages({
    instructions: learnerInstructions(LEARNER_PROMOTE),
    agent: asData(agent),
    analyser: asData(analyser),
    lesson: asData(lesson.text),
    skill: asData(skill),
  });
  const { raw } = await model.withStructuredOutput(PromotionSchema, { name: 'learner-promote', method: 'functionCalling', includeRaw: true }).invoke(messages);
  const parsed = PromotionSchema.safeParse(AIMessage.isInstance(raw) ? raw.tool_calls?.[0]?.args : undefined);
  return parsed.success ? { skill: parsed.data.skill } : { skill: '', problem: `the learner's output is invalid: ${z.prettifyError(parsed.error)}` };
}

const headingsOf = (body: string): string[] => body.split(/\r?\n/).filter((line) => /^#{1,6}\s/.test(line)).map((line) => line.trim());

// The learner may add to the skill, never take away: same name and description, the version bumped by one, every heading kept.
function skillChangeProblem(path: string, before: MemoryFile & { body: string }, text: string): string | undefined {
  let after;
  try {
    after = parseMemoryFile(path, text);
  } catch (error) {
    if (error instanceof InvalidMemoryFile) return `the new skill is invalid: ${error.message}`;
    throw error;
  }
  const changed = [...(after.name === before.name ? [] : ['name']), ...(after.description === before.description ? [] : ['description']), ...(after.version === before.version + 1 ? [] : ['version'])];
  if (changed.length > 0) return `the new skill changes its frontmatter: ${changed.join(', ')}`;
  const kept = new Set(headingsOf(after.body));
  const lost = headingsOf(before.body).filter((heading) => !kept.has(heading));
  if (lost.length > 0) return `the new skill drops the ${lost.length === 1 ? 'heading' : 'headings'} ${lost.map((heading) => `"${heading}"`).join(', ')}`;
  return undefined;
}

const indexPath = (server: string): string => join('memory', 'servers', server, 'INDEX.md');

// A recurring comment seen only on one server is a fact about that server's repo. The learner words one entry per pattern,
// and each must cite at least minWorkItems work items on the server, since no fixture check applies.
async function proposeServerEntries(agent: MemoryAgent, patterns: readonly Pattern[], workItems: readonly WorkItemView[], options: LearningLoopOptions, deps: LearningLoopDeps): Promise<{ candidates: Proposal[]; dropped: DroppedProposal[] }> {
  const byServer = new Map<string, Pattern[]>();
  for (const pattern of patterns) if (pattern.kind === 'recurring-comment' && pattern.server !== undefined) byServer.set(pattern.server, [...(byServer.get(pattern.server) ?? []), pattern]);
  const workItemOf = new Map<string, WorkItemView>();
  for (const workItem of workItems) for (const trace of [...workItem.reviews, ...(workItem.outcome === undefined ? [] : [workItem.outcome])]) workItemOf.set(trace.id, workItem);

  const candidates: Proposal[] = [];
  const dropped: DroppedProposal[] = [];
  for (const [server, serverPatterns] of byServer) {
    const index = isOneSegment(server) ? await readIfFound(join(deps.repo, indexPath(server))) : undefined;
    const messages = await LEARNER_SERVER_ENTRY.template.formatMessages({
      instructions: learnerInstructions(LEARNER_SERVER_ENTRY),
      agent: asData(agent),
      server: asData(server),
      patterns: asData(JSON.stringify(serverPatterns, null, 2)),
      entries: asData(index ?? 'none'),
    });
    const { raw } = await deps.model.withStructuredOutput(ServerEntriesSchema, { name: 'learner-server-entry', method: 'functionCalling', includeRaw: true }).invoke(messages);
    const parsed = ServerEntriesSchema.safeParse(AIMessage.isInstance(raw) ? raw.tool_calls?.[0]?.args : undefined);
    if (!parsed.success) throw new Error(`the learner's output is invalid: ${z.prettifyError(parsed.error)}`);

    const known = new Set(serverPatterns.flatMap((pattern) => pattern.sources));
    for (const entry of parsed.data.entries) {
      const proposal: Proposal = { kind: 'add-server-entry', server, ...entry };
      const unknownAgents = entry.agents.filter((name) => !MemoryAgentSchema.safeParse(name).success);
      const unknownSources = entry.sources.filter((source) => !known.has(source));
      const onServer = new Set(entry.sources.flatMap((source) => workItemOf.get(source) ?? []).filter((w) => w.server === server));
      const reason = !isOneSegment(server)
        ? `server name "${server}" is not one folder name`
        : unknownAgents.length > 0
          ? `it names agents that have no memory: ${unknownAgents.join(', ')}`
          : unknownSources.length > 0
            ? `it cites traces no pattern holds: ${unknownSources.join(', ')}`
            : onServer.size < options.minWorkItems
              ? `it cites ${onServer.size} work items on ${server}, not ${options.minWorkItems}`
              : undefined;
      if (reason === undefined) candidates.push(proposal);
      else dropped.push({ proposal, reason });
    }
  }
  return { candidates, dropped };
}

const slugOf = (title: string): string =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'entry';

const exists = async (path: string): Promise<boolean> => (await readIfFound(path)) !== undefined;

// Writes the entry beside the server's other entries and adds its INDEX.md line, bumping the index's version. A server with
// no memory folder gets one. Returns the entry's file name.
async function writeServerEntry(worktree: string, proposal: Extract<Proposal, { kind: 'add-server-entry' }>): Promise<string> {
  const folder = join(worktree, 'memory', 'servers', proposal.server);
  await mkdir(folder, { recursive: true });
  const base = slugOf(proposal.title);
  let file = `${base}.md`;
  for (let n = 2; await exists(join(folder, file)); n += 1) file = `${base}-${n}.md`;
  const agents = proposal.agents.map((name) => MemoryAgentSchema.parse(name));
  await writeFile(join(folder, file), renderServerMemoryFile({ name: proposal.title, version: 1, description: proposal.description, agents }, `${proposal.text}\n`), 'utf8');

  const line = `- [${proposal.title}](${file}) — agents: ${agents.join(', ')} — ${proposal.description}`;
  const path = indexPath(proposal.server);
  const current = await readIfFound(join(worktree, path));
  await writeFile(join(worktree, path), current === undefined ? newIndex(proposal.server, line) : withIndexLine(path, current, line), 'utf8');
  return file;
}

const newIndex = (server: string, line: string): string =>
  renderServerMemoryFile({ name: `${server} server memory`, version: 1, description: `What holds for the ${server} server's repo.` }, `# ${server}\n\n${line}\n`);

function withIndexLine(path: string, text: string, line: string): string {
  const { name, version, description, body } = parseMemoryFile(path, text);
  return renderServerMemoryFile({ name, version: version + 1, description }, `${body.trimEnd()}\n${line}\n`);
}

type CheckRequest = { readonly agent: MemoryAgent; readonly lessons: readonly Lesson[]; readonly version: number; readonly deps: LearningLoopDeps };

// Each proposal is checked alone against the memory agents load now. One that fails a fixture, or needs more review rounds, is dropped.
async function checkProposals(proposals: readonly Proposal[], { agent, lessons, version, deps }: CheckRequest): Promise<{ kept: Proposal[]; dropped: DroppedProposal[] }> {
  const baseline = await deps.check(deps.memory);
  const kept: Proposal[] = [];
  const dropped: DroppedProposal[] = [];
  for (const proposal of proposals) {
    const results = await deps.check(withProposal(deps.memory, agent, proposal, { lessons, version }));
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

// The memory as the agent would load it with the proposal merged. An example replaces the analyser's current one, and a
// promotion removes the lesson and replaces the analyser skill together.
const withProposal = (store: MemoryStore, agent: MemoryAgent, proposal: Proposal, { lessons, version }: { readonly lessons: readonly Lesson[]; readonly version: number }): MemoryStore => ({
  load: async (loading, server, analyser) => {
    const memory = await store.load(loading, server, analyser);
    if (loading !== agent) return memory;
    if (proposal.kind === 'add-example') {
      if (analyser !== proposal.analyser) return memory;
      return { ...memory, example: proposal.body, versions: { ...memory.versions, example: (memory.versions.example ?? 0) + 1 } };
    }
    const withLessons = { ...memory, lessons: applyProposals(lessons, [proposal], version), versions: { ...memory.versions, lessons: version } };
    if (proposal.kind !== 'promote-lesson' || analyser !== proposal.analyser) return withLessons;
    const skill = parseMemoryFile(analyserSkillPath(agent, proposal.analyser), proposal.skill);
    return { ...withLessons, analyserSkill: skill.body, versions: { ...withLessons.versions, analyserSkill: skill.version } };
  },
});

// Removes what a removal or rollback names, then adds new lessons. At the cap, a new lesson replaces the one with the fewest sources.
function applyProposals(lessons: readonly Lesson[], proposals: readonly Proposal[], version: number): Lesson[] {
  const removed = new Set(proposals.flatMap((p) => (p.kind === 'remove-lesson' || p.kind === 'promote-lesson' ? [p.lesson] : p.kind === 'rollback' ? p.lessons : [])));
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

type MemoryPullRequest = {
  readonly agent: MemoryAgent;
  readonly lessons: { readonly path: string; readonly file: LessonsFile } | undefined;  // undefined when only examples change
  readonly result: Omit<LearningLoopResult, 'pullRequest'>;
};

// The loop never writes memory/ in place: it commits on its own branch, in a worktree, and a person merges the PR.
async function openMemoryPullRequest({ agent, lessons, result }: MemoryPullRequest, deps: LearningLoopDeps): Promise<string> {
  const { worktree, branch, base } = await openWorkspace({ repo: deps.repo, branch: `learning-loop/${agent}-${deps.clock().toISOString().slice(0, 10)}` }, deps);
  let committed = false;
  try {
    const changes: string[] = [];
    if (lessons !== undefined) {
      await writeFile(join(worktree, lessons.path), renderLessonsFile(lessons.file), 'utf8');
      changes.push(`lessons version ${lessons.file.version}`);
    }
    for (const proposal of result.kept) {
      if (proposal.kind !== 'promote-lesson') continue;
      const path = analyserSkillPath(agent, proposal.analyser);
      await writeFile(join(worktree, path), proposal.skill.endsWith('\n') ? proposal.skill : `${proposal.skill}\n`, 'utf8');
      changes.push(`${proposal.analyser} skill version ${parseMemoryFile(path, proposal.skill).version}`);
    }
    for (const proposal of result.kept) {
      if (proposal.kind !== 'add-server-entry') continue;
      changes.push(`${proposal.server} server entry ${await writeServerEntry(worktree, proposal)}`);
    }
    for (const proposal of result.kept) {
      if (proposal.kind !== 'add-example') continue;
      const version = ((await readExample(worktree, agent, proposal.analyser))?.version ?? 0) + 1;
      const path = join(worktree, examplePath(agent, proposal.analyser));
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, renderExampleFile({ name: `${agent} example for ${proposal.analyser}`, version, description: proposal.title, analyser: proposal.analyser, sources: [...proposal.sources] }, proposal.body), 'utf8');
      changes.push(`${proposal.analyser} example version ${version}`);
    }
    await deps.git.commit(worktree, `memory(${agent}): ${changes.join(', ')}\n\n${result.kept.map(proposalLine).join('\n')}\n`);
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
    case 'promote-lesson':
      return `- Promote lesson \`${proposal.lesson}\` into the \`${proposal.analyser}\` skill: ${proposal.text} ${cited(proposal.sources)}`;
    case 'add-server-entry':
      return `- Add \`${proposal.server}\` server entry "${proposal.title}", for ${proposal.agents.map((name) => `\`${name}\``).join(', ')}: ${proposal.text} ${cited(proposal.sources)}`;
    case 'add-example':
      return `- Add worked example for \`${proposal.analyser}\` from work item \`${proposal.workItem}\`: ${proposal.title}. ${cited(proposal.sources)}`;
  }
}

function patternLine(pattern: Pattern): string {
  switch (pattern.kind) {
    case 'recurring-comment':
      return pattern.server === undefined ? `- Recurring comment: ${pattern.comment}` : `- Recurring comment on \`${pattern.server}\`: ${pattern.comment}`;
    case 'review-rounds':
      return `- \`${pattern.analyser}\` averages ${pattern.average.toFixed(1)} review rounds`;
    case 'rejected-commits':
      return `- People rejected ${pattern.sources.length} \`${pattern.analyser}\` commits`;
  }
}

function renderBody({ agent, scores, patterns, kept, dropped }: Omit<LearningLoopResult, 'pullRequest'>): string {
  return [
    `The learning loop's proposals for \`${agent}\`'s memory, from its traces and PR outcomes. Each was checked on the fixture work items. Review each before merging: the agent loads them on its next run.`,
    '',
    ...(kept.some((proposal) => proposal.kind === 'add-server-entry')
      ? ['Server entries skip the fixture check, since the fixtures are other servers. Each cites the work items on its server that it comes from.', '']
      : []),
    ...(kept.some((proposal) => proposal.kind === 'add-example')
      ? ["**Each worked example comes from a customer's repo.** Check it quotes nothing private, such as a name, a URL or a business rule, before merging. Examples never leave this repo.", '']
      : []),
    '## Proposed',
    '',
    ...kept.map(proposalLine),
    ...(dropped.length === 0 ? [] : ['', '## Dropped', '', ...dropped.map(({ proposal, reason }) => `${proposalLine(proposal)} Dropped: ${reason}.`)]),
    ...(patterns.length === 0 ? [] : ['', '## Patterns found', '', ...patterns.map(patternLine)]),
    ...(scores.length === 0 ? [] : ['', '## Scorecard', '', `\`${agent}\` at the current lessons version and the one before, from every trace the loop read.`, '', renderScorecard(scores)]),
  ].join('\n') + '\n';
}
