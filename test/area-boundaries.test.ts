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

type Import = { readonly file: string; readonly specifier: string; readonly target: string };

async function crossAreaImports(): Promise<readonly Import[]> {
  const files = (await readdir(SRC, { recursive: true })).filter((file) => file.endsWith('.ts')).map((file) => join(SRC, file));
  const imports = await Promise.all(
    files.map(async (file) =>
      [...(await readFile(file, 'utf8')).matchAll(IMPORT)].flatMap(([, specifier = '']) => {
        const target = resolve(dirname(file), specifier);
        return target.startsWith(SRC) && areaOf(target) !== areaOf(file) ? [{ file, specifier, target }] : [];
      }),
    ),
  );
  return imports.flat();
}

const describeImport = ({ file, specifier }: Import) => `${relative(SRC, file)} → ${specifier}`;

describe('area boundaries', () => {
  it('imports_acrossAreas_goThroughEntryPointOnly', async () => {
    const throughSideDoor = (await crossAreaImports()).filter(({ file, target }) => {
      const isEntryPoint = relative(join(SRC, areaOf(target) ?? ''), target) === 'index.js';
      return !isEntryPoint || areaOf(file) === 'shared';
    });
    expect(throughSideDoor.map(describeImport)).toEqual([]);
  });

  // PIPELINE wires every area together, so an area importing it would be a cycle.
  it('imports_ofPipeline_comeOnlyFromCompositionRoot', async () => {
    const intoPipeline = (await crossAreaImports()).filter(({ file, target }) => areaOf(target) === 'pipeline' && areaOf(file) !== undefined);
    expect(intoPipeline.map(describeImport)).toEqual([]);
  });
});
