import { join } from 'node:path';
import { z } from 'zod';
import { CodeFactoryRunSchema, type FindingSkip, findingsToSkip, type GitHubClient, InvalidReport } from '../code-factory/index.js';
import { errorReason } from '../shared/index.js';
import type { CommandDeps } from './command.js';

export type EarlierRunDeps = Pick<CommandDeps, 'readFile'> & { readonly glob: (patterns: readonly string[], cwd: string) => Promise<string[]> };

// runs/<id>.json only: a revision file sits beside its run and holds no work items of its own.
const RUN_FILE = /^[0-9a-f]{16}\.json$/;

export async function readEarlierRuns(runsDir: string, deps: EarlierRunDeps): Promise<z.infer<typeof CodeFactoryRunSchema>[]> {
  const files = (await deps.glob(['*.json'], runsDir)).filter((file) => RUN_FILE.test(file)).toSorted();
  return Promise.all(
    files.map(async (file) => {
      const path = join(runsDir, file);
      let json: unknown;
      try {
        json = JSON.parse(await deps.readFile(path));
      } catch (error) {
        throw new InvalidReport(path, `not JSON: ${errorReason(error)}`, { cause: error });
      }
      const result = CodeFactoryRunSchema.safeParse(json);
      if (!result.success) throw new InvalidReport(path, z.prettifyError(result.error), { cause: result.error });
      return result.data;
    }),
  );
}

// One GitHub call per PR that holds a committed work item.
export async function skipFromEarlierRuns(runsDir: string, github: GitHubClient, options: { readonly includeRejected: boolean }, deps: EarlierRunDeps): Promise<Map<string, FindingSkip>> {
  const runs = await readEarlierRuns(runsDir, deps);
  const pullRequests = new Set(runs.filter((run) => run.outcomes.some((outcome) => outcome.status === 'committed')).flatMap((run) => (run.pullRequest === undefined ? [] : [run.pullRequest])));
  const states = new Map(await Promise.all([...pullRequests].map(async (url) => [url, (await github.getPullRequest(url)).state] as const)));
  return findingsToSkip(runs, states, options);
}
