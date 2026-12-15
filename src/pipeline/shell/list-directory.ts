import { readdir } from 'node:fs/promises';
import { isMissing } from '../folder-files.js';
import type { DirEntry } from './complete.js';

const isUnreadable = (error: unknown): boolean => isMissing(error) || (error instanceof Error && 'code' in error && (error.code === 'ENOTDIR' || error.code === 'EACCES' || error.code === 'EPERM'));

/** A folder's entries, sorted by name. A missing or unreadable folder has none: completion offers nothing rather than failing. */
export async function listDirectory(dir: string): Promise<readonly DirEntry[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.map((entry) => ({ name: entry.name, isDirectory: entry.isDirectory() })).toSorted((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    if (isUnreadable(error)) return [];
    throw error;
  }
}
