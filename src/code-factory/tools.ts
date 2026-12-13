import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { errorReason } from '../shared/index.js';
import { childEnvironment } from './child-env.js';
import type { Run } from './git-client.js';

const MAX_PATCH_LINES = 400;
const COMMAND_TIMEOUT_MS = 300_000;
const MAX_OUTPUT_LINES = 200;
const MAX_BUFFER = 16 * 1024 * 1024;

const CommandSchema = z.enum(['npm test', 'npm run lint', 'npm run typecheck']);

const NPM_ARGS: Readonly<Record<z.infer<typeof CommandSchema>, readonly string[]>> = {
  'npm test': ['test'],
  'npm run lint': ['run', 'lint'],
  'npm run typecheck': ['run', 'typecheck'],
};

export class ToolRejected extends Error {
  override readonly name = 'ToolRejected';
}

export async function createWorkspaceTools(worktree: string, run: Run) {
  const root = await realpath(worktree);
  const inside = (path: string): boolean => {
    const rel = relative(root, path);
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
  };

  // Resolves a path the model gave, through `..` and symlinks, and rejects it unless it stays in the worktree.
  async function safePath(path: string): Promise<string> {
    if (isAbsolute(path)) throw new ToolRejected(`${path}: use a path relative to the worktree`);
    const full = resolve(root, path);
    if (!inside(full)) throw new ToolRejected(`${path}: outside the worktree`);
    if (relative(root, full).split(sep).some((part) => part.toLowerCase() === '.git')) throw new ToolRejected(`${path}: .git is off limits`);
    if (!inside(await realpathOfNearest(full))) throw new ToolRejected(`${path}: a symlink leads outside the worktree`);
    return full;
  }

  const readFileTool = tool(async ({ path }) => readFile(await safePath(path), 'utf8'), {
    name: 'read_file',
    description: 'Read one file in the worktree.',
    schema: z.strictObject({ path: z.string().min(1).describe('Path relative to the worktree root') }),
  });

  const searchTool = tool(
    async ({ query, path }) => {
      const scope = path === undefined ? [] : [relative(root, await safePath(path)) || '.'];
      try {
        const { stdout } = await run('git', ['grep', '--untracked', '-n', '-I', '--fixed-strings', '-e', query, '--', ...scope], { cwd: root, maxBuffer: MAX_BUFFER });
        return firstLines(stdout);
      } catch (error) {
        if (exitCodeOf(error) === 1) return 'No matches';
        throw error;
      }
    },
    {
      name: 'search',
      description: 'Search the worktree for a fixed string. Returns path:line:text for each match.',
      schema: z.strictObject({
        query: z.string().min(1).max(200),
        path: z.string().min(1).optional().describe('Limit the search to this file or folder, relative to the worktree root'),
      }),
    },
  );

  const applyPatchTool = tool(
    async ({ patch }) => {
      if (/^(new file mode|new mode) 120000/m.test(patch)) throw new ToolRejected('patches may not create symlinks');
      const dir = await mkdtemp(join(tmpdir(), 'patch-'));
      try {
        const file = join(dir, 'change.diff');
        await writeFile(file, patch, 'utf8');
        const files = parseNumstat(await gitApply(root, run, ['--numstat', '-z', file]));
        const changed = files.reduce((sum, f) => sum + f.added + f.deleted, 0);
        if (changed > MAX_PATCH_LINES) throw new ToolRejected(`the patch changes ${changed} lines, over the limit of ${MAX_PATCH_LINES}`);
        for (const f of files) for (const path of f.paths) await safePath(path);
        // git apply is atomic: a patch that fails anywhere changes nothing.
        await gitApply(root, run, [file]);
        return `Applied to ${files.flatMap((f) => f.paths).join(', ')}`;
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    {
      name: 'apply_patch',
      description: `Apply a unified diff to the worktree, with a/ and b/ path prefixes. At most ${MAX_PATCH_LINES} changed lines.`,
      schema: z.strictObject({ patch: z.string().min(1) }),
    },
  );

  const runCommandTool = tool(
    async ({ command }) => {
      const options = { cwd: root, timeout: COMMAND_TIMEOUT_MS, maxBuffer: MAX_BUFFER, shell: process.platform === 'win32', env: childEnvironment() };
      try {
        const { stdout, stderr } = await run('npm', NPM_ARGS[command], options);
        return `exit code 0\n${lastLines(stdout + stderr)}`;
      } catch (error) {
        const failure = ExecFailureSchema.safeParse(error).data;
        if (failure?.killed === true) return `timed out after ${COMMAND_TIMEOUT_MS / 60_000} minutes\n${lastLines(outputOf(error))}`;
        if (failure?.code === undefined) throw error;
        return `exit code ${failure.code}\n${lastLines(outputOf(error))}`;
      }
    },
    {
      name: 'run_command',
      description: `Run one allowed command in the worktree. Returns the exit code and the last ${MAX_OUTPUT_LINES} lines of output.`,
      schema: z.strictObject({ command: CommandSchema }),
    },
  );

  return { readFile: readFileTool, search: searchTool, applyPatch: applyPatchTool, runCommand: runCommandTool };
}

export type WorkspaceTools = Awaited<ReturnType<typeof createWorkspaceTools>>;

// A new file has no realpath yet, so resolve its nearest existing parent.
async function realpathOfNearest(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    const parent = dirname(path);
    if (!isNotFound(error) || parent === path) throw error;
    return join(await realpathOfNearest(parent), relative(parent, path));
  }
}

async function gitApply(root: string, run: Run, args: readonly string[]): Promise<string> {
  try {
    // Models miscount the line totals in hunk headers, which truncates or corrupts the patch. --recount ignores them.
    return (await run('git', ['apply', '-p1', '--recount', ...args], { cwd: root })).stdout;
  } catch (error) {
    throw new ToolRejected(`the patch does not apply: ${outputOf(error) || errorReason(error)}`, { cause: error });
  }
}

type PatchFile = { readonly added: number; readonly deleted: number; readonly paths: readonly string[] };

// `git apply --numstat -z` lists "added\tdeleted\tpath\0", or "added\tdeleted\t\0from\0to\0" for a rename.
function parseNumstat(output: string): PatchFile[] {
  const tokens = output.split('\0');
  const files: PatchFile[] = [];
  for (let i = 0; i < tokens.length && tokens[i] !== ''; i++) {
    const [added = '', deleted = '', path = ''] = (tokens[i] ?? '').split('\t');
    if (added === '-' || deleted === '-') throw new ToolRejected('binary patches are not allowed');
    const paths = path === '' ? [tokens[++i] ?? '', tokens[++i] ?? ''] : [path];
    files.push({ added: Number(added), deleted: Number(deleted), paths });
  }
  return files;
}

const firstLines = (text: string): string => text.split('\n').slice(0, MAX_OUTPUT_LINES).join('\n').trimEnd();

const lastLines = (text: string): string => text.trimEnd().split('\n').slice(-MAX_OUTPUT_LINES).join('\n');

const isNotFound = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT';

// A failed execFile rejects with its exit code and output on the error.
const ExecFailureSchema = z.object({
  code: z.int().nullish(),
  killed: z.boolean().optional(),
  stdout: z.string().optional(),
  stderr: z.string().optional(),
});

const exitCodeOf = (error: unknown): number | undefined => ExecFailureSchema.safeParse(error).data?.code ?? undefined;

const outputOf = (error: unknown): string => {
  const { stdout = '', stderr = '' } = ExecFailureSchema.safeParse(error).data ?? {};
  return [stdout, stderr].filter((part) => part !== '').join('\n').trim();
};
