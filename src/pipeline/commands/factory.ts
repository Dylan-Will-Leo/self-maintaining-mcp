import { join } from 'node:path';
import { buildWorkItems, type CodeFactoryReport, type CodeFactoryRun, InvalidReport, parseReport, runCodeFactory, type RunCodeFactoryDeps } from '../../code-factory/index.js';
import { errorReason } from '../../shared/index.js';
import { type CommandDeps, defineCommand, EXIT } from '../command.js';
import { type CodeFactoryDepsInput, createCodeFactoryDeps } from '../deps.js';
import { type EarlierRunDeps, skipFromEarlierRuns } from '../earlier-runs.js';
import { DEFAULT_SETTINGS_PATH, readRequired } from '../folder-files.js';
import { loadServerFolder, serverFolderPaths } from '../server-folder.js';
import { createFactoryProgressView, type FactoryProgressView } from '../ui/factory-progress-view.js';
import { printsJson, summaryOutput } from '../ui/terminal.js';

const USAGE = 'Usage: self-maintaining-mcp factory --server <dir> --report <file>... [--dry-run] [--include-rejected] [--max-cost <usd>] [--settings <adapt.yaml>]';

const DRY_RUN_SKIPS_NOTHING = "a dry run reads no GitHub token, so it doesn't check earlier runs' pull requests";

export type FactoryDeps = CommandDeps & CodeFactoryDepsInput & EarlierRunDeps;

export const factory = defineCommand({
  summary: 'Fix findings from reports as commits on a new branch, then open a pull request',
  confirm: { unless: 'dry-run' },
  usage: USAGE,
  options: {
    server: { type: 'string' },
    report: { type: 'string', multiple: true },
    'dry-run': { type: 'boolean' },
    'include-rejected': { type: 'boolean' },
    'max-cost': { type: 'string' },
    settings: { type: 'string' },
  },
  required: ['server', 'report'],
  run: async ({ server, report: reportPaths, 'dry-run': dryRun = false, 'include-rejected': includeRejected = false, 'max-cost': maxCost, settings = DEFAULT_SETTINGS_PATH, json }, deps: FactoryDeps) => {
    const maxCostUsd = maxCost === undefined ? undefined : Number(maxCost);
    if (maxCostUsd !== undefined && !(maxCostUsd > 0)) {
      deps.stderr(USAGE);
      return EXIT.usage;
    }
    const folder = await loadServerFolder(server, { readFile: deps.readFile, defaults: await readRequired(settings, deps.readFile) });
    const reports = await Promise.all(reportPaths.map((path) => readReport(path, deps)));
    const codeFactoryDeps = await createCodeFactoryDeps(folder, { reports, dryRun, ...(maxCostUsd === undefined ? {} : { maxCostUsd }) }, deps);
    const output = summaryOutput(deps, json);
    const start = { server: folder.pipeline.server, workItems: buildWorkItems(reports).workItems, dryRun };
    const progress = output === undefined ? undefined : createFactoryProgressView(codeFactoryDeps.traces, start, { output, clock: deps.clock });
    const runsDir = serverFolderPaths(server).runs;
    let run: CodeFactoryRun;
    try {
      const skip = dryRun ? undefined : await skipFromEarlierRuns(runsDir, codeFactoryDeps.github, { includeRejected }, deps);
      run = await runCodeFactory({ reports, repo: folder.pipeline.repo, githubRepo: folder.pipeline.githubRepo, ...(skip === undefined ? {} : { skip }) }, withProgress(codeFactoryDeps, progress));
    } finally {
      codeFactoryDeps.history?.close();
    }
    progress?.finish(run);
    const runPath = join(runsDir, `${run.id}.json`);
    await deps.writeFile(runPath, `${JSON.stringify(run, null, 2)}\n`);
    if (printsJson(deps, json)) deps.stdout(JSON.stringify({ ...summary(runPath, run), ...(dryRun ? { skippedNotChecked: DRY_RUN_SKIPS_NOTHING } : {}) }));
    return run.outcomes.some((outcome) => outcome.status === 'dead-lettered') ? EXIT.failed : EXIT.ok;
  },
});

const withProgress = (codeFactoryDeps: RunCodeFactoryDeps, progress: FactoryProgressView | undefined): RunCodeFactoryDeps =>
  progress === undefined ? codeFactoryDeps : { ...codeFactoryDeps, traces: progress.traces };

async function readReport(path: string, deps: FactoryDeps): Promise<CodeFactoryReport> {
  const text = await readRequired(path, deps.readFile);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new InvalidReport(path, `not JSON: ${errorReason(error)}`, { cause: error });
  }
  try {
    return parseReport(json, 0);
  } catch (error) {
    if (!(error instanceof InvalidReport)) throw error;
    throw new InvalidReport(path, error.message.slice(`${error.source}: `.length), { cause: error });
  }
}

const summary = (runPath: string, run: CodeFactoryRun) => ({
  run: runPath,
  branch: run.branch,
  ...(run.pullRequest === undefined ? {} : { pullRequest: run.pullRequest }),
  outcomes: run.outcomes.map((outcome) => ({ workItem: outcome.workItem, status: outcome.status, ...('reason' in outcome ? { reason: outcome.reason } : {}) })),
  skipped: run.skipped.map(({ finding, reason, pullRequest }) => ({ finding: finding.id, reason, pullRequest })),
  cost: run.cost,
});
