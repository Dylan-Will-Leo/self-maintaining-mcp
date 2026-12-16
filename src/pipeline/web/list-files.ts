import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isMissing } from '../folder-files.js';
import type { FileEntry } from './server-folders.js';

export async function listFiles(dir: string): Promise<readonly FileEntry[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if (isMissing(error) || (error instanceof Error && 'code' in error && error.code === 'ENOTDIR')) return [];
    throw error;
  }
  const entries = await Promise.all(
    names.map(async (name) => {
      const info = await stat(join(dir, name));
      return { name, isDirectory: info.isDirectory(), modifiedMs: info.mtimeMs };
    }),
  );
  return entries.toSorted((a, b) => a.name.localeCompare(b.name));
}
