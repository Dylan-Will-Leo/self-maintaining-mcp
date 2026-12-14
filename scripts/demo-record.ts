// npm run demo:record: records the README's demo GIF, docs/demo.gif, from scripts/demo.tape on a fresh demo folder.
// Needs vhs on PATH, a build (npm run build), and a model for factory (see plans/PIPELINE/DEMO.md).
import { execFile, spawn } from 'node:child_process';
import { access, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { bannerModels } from '../src/pipeline/index.js';
import { setUpDemo } from '../test/demo-setup.js';

const ROOT = resolve(import.meta.dirname, '..');
const BIN = join(ROOT, 'dist', 'bin.js');
const TAPE = join(ROOT, 'scripts', 'demo.tape');
const GIF = join(ROOT, 'docs', 'demo.gif');
const MAX_GIF_BYTES = 2 * 1024 * 1024;
const NEW_SPEC = join(ROOT, 'fixtures', 'api', 'v2-required-field', 'openapi.yaml');

async function check(): Promise<string | undefined> {
  try {
    await promisify(execFile)('vhs', ['--version']);
  } catch {
    return 'vhs is not on PATH: brew install vhs (see https://github.com/charmbracelet/vhs)';
  }
  try {
    await access(BIN);
  } catch {
    return 'no build: run npm run build first';
  }
  if (bannerModels(process.env).kind === 'none') return 'no model set: factory needs one, see plans/PIPELINE/DEMO.md';
  return undefined;
}

const RunCostSchema = z.object({ cost: z.object({ totalUsd: z.number(), inputTokens: z.number(), outputTokens: z.number() }) });

// What the recorded factory run spent, from its runs/<id>.json, so DEMO.md can say what a recording costs.
async function factoryCost(server: string): Promise<string> {
  const runs = join(server, 'runs');
  const files = (await readdir(runs)).filter((name) => name.endsWith('.json'));
  const costs = await Promise.all(files.map(async (name) => RunCostSchema.parse(JSON.parse(await readFile(join(runs, name), 'utf8'))).cost));
  return costs.map(({ totalUsd, inputTokens, outputTokens }) => `factory: ${inputTokens} input and ${outputTokens} output tokens, $${totalUsd.toFixed(3)}`).join('\n');
}

const run = (command: string, args: readonly string[], env: NodeJS.ProcessEnv): Promise<number> =>
  new Promise((done, fail) => {
    const child = spawn(command, args, { cwd: ROOT, env, stdio: 'inherit' });
    child.on('error', fail);
    child.on('close', (code) => {
      done(code ?? 1);
    });
  });

const problem = await check();
if (problem !== undefined) {
  console.error(problem);
  process.exit(1);
}

const out = await mkdtemp(join(tmpdir(), 'demo-record-'));
try {
  const { server } = await setUpDemo(out);
  const recorded = await run(process.execPath, [BIN, 'collect-spec', '--spec', NEW_SPEC, '--ref', 'demo-v2', '--out', join(server, 'observations.jsonl')], process.env);
  if (recorded !== 0) throw new Error(`collect-spec exited ${recorded}`);
  const taped = await run('vhs', [TAPE], { ...process.env, DEMO_SERVER: server, DEMO_BIN: BIN });
  if (taped !== 0) throw new Error(`vhs exited ${taped}`);
  process.stdout.write(`${await factoryCost(server)}\n`);
  const { size } = await stat(GIF);
  const megabytes = (size / 1024 / 1024).toFixed(1);
  if (size > MAX_GIF_BYTES) throw new Error(`docs/demo.gif is ${megabytes} MB, over 2 MB: raise PlaybackSpeed or lower Framerate in scripts/demo.tape`);
  process.stdout.write(`Wrote docs/demo.gif (${megabytes} MB)\n`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await rm(out, { recursive: true, force: true });
}
