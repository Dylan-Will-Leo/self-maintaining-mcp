import { join } from 'node:path';
import { z } from 'zod';
import {
  type AdaptCost,
  type AdaptReport,
  AdaptReportSchema,
  type DeadLetter,
  DeadLetterSchema,
  defaultAnalysers,
  loadAgentConfig,
  renderReport,
  runAnalyserStep,
} from '../../mcp/index.js';
import { mergeFindings } from '../../shared/index.js';
import { type CommandDeps, defineCommand, EXIT } from '../command.js';
import { countByUrgency, DEFAULT_SETTINGS_PATH, isMissing, readRequired, writeReportFiles } from '../folder-files.js';
import { InvalidServerFolder } from '../invalid-server-folder.js';
import { noModel } from '../no-model.js';
import { loadServerFolder, serverFolderPaths } from '../server-folder.js';
import { renderAdaptSummary } from '../ui/adapt-summary.js';
import { printResult } from '../ui/terminal.js';
import { type AdaptDeps, analyserPrice, loadAdaptContext } from './adapt.js';

const USAGE = 'Usage: self-maintaining-mcp replay --server <dir> --dead-letter <id> [--settings <adapt.yaml>]';

// An adapt step's dead letter: a spec step's covers two spec versions, not a usage log window.
type AnalyserDeadLetter = Extract<DeadLetter, { readonly window: unknown }>;

export const replay = defineCommand({
  usage: USAGE,
  options: { server: { type: 'string' }, 'dead-letter': { type: 'string' }, settings: { type: 'string' } },
  required: ['server', 'dead-letter'],
  run: async ({ server, 'dead-letter': id, settings: settingsPath = DEFAULT_SETTINGS_PATH, json }, deps: AdaptDeps) => {
    const folder = await loadServerFolder(server, { readFile: deps.readFile, defaults: await readRequired(settingsPath, deps.readFile) });
    const deadLetter = await findDeadLetter(serverFolderPaths(server).deadLetters, id, deps);
    const analyser = defaultAnalysers(folder.settings).find((candidate) => candidate.name === deadLetter.analyser);
    if (analyser === undefined) throw new InvalidServerFolder(serverFolderPaths(server).deadLetters, `dead letter ${id} names ${deadLetter.analyser}, which is not an analyser`);

    const config = deadLetter.method === 'model' ? loadAgentConfig(deps.env) : undefined;
    const model = config === undefined ? noModel() : deps.createModel(config, 'analyser', folder.settings.model);
    const price = config === undefined ? undefined : analyserPrice(config);
    const base = await readBaseReport(server, deadLetter, deps);
    const ctx = await loadAdaptContext(folder, deadLetter.window, deps);
    const deadLetters = deps.createDeadLetterSink(serverFolderPaths(server).deadLetters);
    const result = await runAnalyserStep(ctx, analyser, deadLetter.method, { settings: folder.settings, clock: deps.clock, model, ...(price === undefined ? {} : { price }), deadLetters });

    const report: AdaptReport = {
      ...base,
      generatedAt: deps.clock().toISOString(),
      findings: mergeFindings([...base.findings, ...result.findings]),
      deadLetters: [...base.deadLetters.filter((other) => other.id !== id), ...(result.deadLetter === undefined ? [] : [result.deadLetter])],
      overrides: folder.settings.overrides,
      cost: base.cost === undefined ? result.cost : addCosts(base.cost, result.cost),
    };
    const reports = await writeReportFiles(server, replayedName(deadLetter), report, renderReport(report), deps);
    printResult(deps, json, {
      jsonLine: JSON.stringify({ reports, findings: countByUrgency(report.findings), deadLetters: report.deadLetters }),
      render: (options) => renderAdaptSummary(report, { command: 'replay', rulesOnly: deadLetter.method === 'rules', reportPath: reports.markdown }, options),
    });
    return result.deadLetter === undefined ? EXIT.ok : EXIT.failed;
  },
});

async function findDeadLetter(path: string, id: string, deps: CommandDeps): Promise<AnalyserDeadLetter> {
  const lines = (await readRequired(path, deps.readFile)).split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (line.trim() === '') continue;
    const parsed = DeadLetterSchema.safeParse(parseJson(line));
    if (!parsed.success) throw new InvalidServerFolder(path, `line ${i + 1}: ${z.prettifyError(parsed.error)}`, { cause: parsed.error });
    const deadLetter = parsed.data;
    if (deadLetter.id === id && 'window' in deadLetter) return deadLetter;
  }
  throw new InvalidServerFolder(path, `has no adapt dead letter with id ${id}`);
}

const parseJson = (line: string): unknown => {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
};

const reportName = (deadLetter: AnalyserDeadLetter): string => `${deadLetter.window.to.slice(0, 10)}-adapt`;
const replayedName = (deadLetter: AnalyserDeadLetter): string => `${reportName(deadLetter)}-replayed`;

// A second replay of the same window builds on the first, so every recovered step stays in one report.
async function readBaseReport(server: string, deadLetter: AnalyserDeadLetter, deps: CommandDeps): Promise<AdaptReport> {
  const dir = serverFolderPaths(server).reports;
  const replayed = join(dir, `${replayedName(deadLetter)}.json`);
  const path = (await exists(replayed, deps)) ? replayed : join(dir, `${reportName(deadLetter)}.json`);
  const parsed = AdaptReportSchema.safeParse(parseJson(await readRequired(path, deps.readFile)));
  if (!parsed.success) throw new InvalidServerFolder(path, z.prettifyError(parsed.error), { cause: parsed.error });
  return parsed.data;
}

async function exists(path: string, deps: CommandDeps): Promise<boolean> {
  try {
    await deps.readFile(path);
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

function addCosts(a: AdaptCost, b: AdaptCost): AdaptCost {
  const byAnalyser: Partial<Record<keyof AdaptCost['byAnalyser'], number>> = { ...a.byAnalyser };
  for (const [name, usd] of Object.entries(b.byAnalyser) as [keyof AdaptCost['byAnalyser'], number][]) byAnalyser[name] = (byAnalyser[name] ?? 0) + usd;
  const usageMissing = (a.usageMissing ?? 0) + (b.usageMissing ?? 0);
  return {
    totalUsd: a.totalUsd + b.totalUsd,
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    calls: a.calls + b.calls,
    byAnalyser,
    ...(usageMissing === 0 ? {} : { usageMissing }),
    ...(a.unpriced === true || b.unpriced === true ? { unpriced: true as const } : {}),
  };
}
