import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(import.meta.dirname, '../src');
const IMPORT = /from '(\.{1,2}\/[^']+)'/g;

// Files directly in src/ (bin.ts, cli.ts) are the composition root, not an area.
const areaOf = (path: string): string | undefined => {
  const [area, ...rest] = relative(SRC, path).split(sep);
  return rest.length > 0 ? area : undefined;
};

async function crossAreaImports(): Promise<readonly string[]> {
  const files = (await readdir(SRC, { recursive: true })).filter((file) => file.endsWith('.ts')).map((file) => join(SRC, file));
  const imports = await Promise.all(
    files.map(async (file) =>
      [...(await readFile(file, 'utf8')).matchAll(IMPORT)].flatMap(([, specifier = '']) => {
        const target = resolve(dirname(file), specifier);
        if (!target.startsWith(SRC) || areaOf(target) === areaOf(file)) return [];
        const isEntryPoint = relative(join(SRC, areaOf(target) ?? ''), target) === 'index.js';
        return isEntryPoint && areaOf(file) !== 'shared' ? [] : [`${relative(SRC, file)} → ${specifier}`];
      }),
    ),
  );
  return imports.flat();
}

describe('area boundaries', () => {
  it('imports_acrossAreas_goThroughEntryPointOnly', async () => {
    expect(await crossAreaImports()).toEqual([]);
  });
});
