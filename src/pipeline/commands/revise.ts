import { basename, dirname, join } from 'node:path';
import { z } from 'zod';
import { CodeFactoryRunSchema, isApiSpecialist, type Revision, reviseRun } from '../../code-factory/index.js';
import { errorReason } from '../../shared/index.js';
import { type CommandDeps, defineCommand, EXIT } from '../command.js';
import { type CodeFactoryDepsInput, createCodeFactoryDeps } from '../deps.js';
import type { EarlierRunDeps } from '../earlier-runs.js';
import { DEFAULT_SETTINGS_PATH, readRequired } from '../folder-files.js';
import { InvalidServerFolder } from '../invalid-server-folder.js';
import { loadServerFolder } from '../server-folder.js';

const USAGE = 'Usage: self-maintaining-mcp revise --server <dir> --run <runs/id.json> [--settings <adapt.yaml>]';

export type ReviseDeps = CommandDeps & CodeFactoryDepsInput & Pick<EarlierRunDeps, 'glob'>;

// No dry run: revising means pushing to the PR's branch and replying on it.
export const revise = defineCommand({
  summary: 'Answer the review comments on a code factory pull request with new commits',
  confirm: 'always',
  usage: USAGE,
  options: { server: { type: 'string' }, run: { type: 'string' }, settings: { type: 'string' } },
  required: ['server', 'run'],
  run: async ({ server, run: runPath, settings = DEFAULT_SETTINGS_PATH }, deps: ReviseDeps) => {
    const folder = await loadServerFolder(server, { readFile: deps.readFile, defaults: await readRequired(settings, deps.readFile) });
    const run = await readRun(runPath, deps);
    const needsSpec = run.workItems.some((workItem) => isApiSpecialist(workItem.specialist));
    const codeFactoryDeps = await createCodeFactoryDeps(folder, { reports: [], dryRun: false, ...(run.window === undefined ? {} : { window: run.window }), needsSpec }, deps);
    let revision: Revision;
    try {
      revision = await reviseRun({ run, repo: folder.pipeline.repo }, codeFactoryDeps);
    } finally {
      codeFactoryDeps.history?.close();
    }
    const revisionPath = await nextRevisionPath(runPath, run.id, deps);
    await deps.writeFile(revisionPath, `${JSON.stringify(revision, null, 2)}\n`);
    deps.stdout(JSON.stringify(summary(revisionPath, run.pullRequest, revision)));
    return revision.outcomes.some((outcome) => outcome.status === 'dead-lettered') ? EXIT.failed : EXIT.ok;
  },
});

async function readRun(path: string, deps: ReviseDeps): Promise<z.infer<typeof CodeFactoryRunSchema>> {
  const text = await readRequired(path, deps.readFile);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new InvalidServerFolder(path, `not JSON: ${errorReason(error)}`, { cause: error });
  }
  const result = CodeFactoryRunSchema.safeParse(json);
  if (!result.success) throw new InvalidServerFolder(path, z.prettifyError(result.error).replaceAll('\n', ' '), { cause: result.error });
  return result.data;
}

// n counts the run's earlier revisions, so each revise keeps its own file.
async function nextRevisionPath(runPath: string, id: string, deps: ReviseDeps): Promise<string> {
  const dir = dirname(runPath);
  const prefix = `${id}-revision-`;
  const earlier = (await deps.glob(['*-revision-*.json'], dir)).filter((file) => basename(file).startsWith(prefix)).length;
  return join(dir, `${prefix}${earlier + 1}.json`);
}

const summary = (revisionPath: string, pullRequest: string | undefined, revision: Revision) => ({
  revision: revisionPath,
  run: revision.run,
  ...(pullRequest === undefined ? {} : { pullRequest }),
  outcomes: revision.outcomes.map((outcome) => ({
    comment: outcome.comment,
    workItem: outcome.workItem,
    status: outcome.status,
    ...(outcome.status === 'committed' ? { commit: outcome.commit } : { reason: outcome.reason }),
  })),
  replies: revision.replies.map(({ comment, kind }) => ({ comment, kind })),
  skipped: revision.skipped,
  cost: revision.cost,
});
