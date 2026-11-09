import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type { AnalyserName } from '../mcp/index.js';
import { errorReason } from '../shared/index.js';
import type { AgentName } from './routing.js';

export class InvalidMemoryFile extends Error {
  override readonly name = 'InvalidMemoryFile';

  constructor(
    readonly file: string,
    detail: string,
    options?: ErrorOptions,
  ) {
    super(`${file}: ${detail}`, options);
  }
}

const MAX_LESSONS = 50;

const MemoryFileSchema = z.strictObject({
  name: z.string().min(1),
  version: z.int().positive(),
  description: z.string().min(1),
});

const LessonSchema = z.strictObject({
  id: z.string().min(1),
  text: z.string().min(1),
  sources: z.array(z.string().min(1)).min(1),
  addedIn: z.int().positive(),
});

const LessonsFileSchema = MemoryFileSchema.extend({ lessons: z.array(LessonSchema).max(MAX_LESSONS) });

export type MemoryFile = z.infer<typeof MemoryFileSchema>;
export type Lesson = z.infer<typeof LessonSchema>;

export type MemoryVersions = { readonly skill: number; readonly analyserSkill?: number; readonly lessons: number };

export type AgentMemory = {
  readonly skill: string;
  readonly analyserSkill?: string;
  readonly lessons: readonly Lesson[];
  readonly server: readonly string[];  // the INDEX.md entries marked for this agent
  readonly versions: MemoryVersions;
};

// The orchestrator is code and has no memory.
export type MemoryAgent = Exclude<AgentName, 'orchestrator'>;

export type MemoryStore = { load(agent: MemoryAgent, server: string, analyser?: AnalyserName): Promise<AgentMemory> };

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

/** Parses one file under `memory/`. `file` is its path from the memory root, used in errors and to pick the schema. */
export function parseMemoryFile(file: string, text: string): MemoryFile & { body: string } {
  return parseWith(file, text, basename(file) === 'lessons.md' ? LessonsFileSchema : MemoryFileSchema);
}

function parseWith<T extends object>(file: string, text: string, schema: z.ZodType<T>): T & { body: string } {
  const match = FRONTMATTER.exec(text);
  if (match === null) throw new InvalidMemoryFile(file, 'must start with --- frontmatter ---');
  let fields: unknown;
  try {
    fields = parseYaml(match[1] ?? '');
  } catch (error) {
    throw new InvalidMemoryFile(file, `frontmatter is not valid YAML: ${errorReason(error)}`, { cause: error });
  }
  const result = schema.safeParse(fields);
  if (!result.success) throw new InvalidMemoryFile(file, z.prettifyError(result.error), { cause: result.error });
  return { ...result.data, body: text.slice(match[0].length).replace(/^(\r?\n)+/, '') };
}

export function createFileMemoryStore(root: string): MemoryStore {
  const read = async <T extends object>(file: string, schema: z.ZodType<T>) =>
    parseWith(file, await readFile(join(root, ...file.split('/')), 'utf8'), schema);

  const readAnalyserSkill = async (agent: MemoryAgent, analyser: AnalyserName | undefined) => {
    if (analyser === undefined) return undefined;
    try {
      return await read(`agents/${agent}/skills/${analyser}.md`, MemoryFileSchema);
    } catch (error) {
      if (isNotFound(error)) return undefined;
      throw error;
    }
  };

  return {
    async load(agent, _server, analyser) {
      const [skill, analyserSkill, lessons] = await Promise.all([
        read(`agents/${agent}/SKILL.md`, MemoryFileSchema),
        readAnalyserSkill(agent, analyser),
        read(`agents/${agent}/lessons.md`, LessonsFileSchema),
      ]);
      if (analyserSkill === undefined) {
        return { skill: skill.body, lessons: lessons.lessons, server: [], versions: { skill: skill.version, lessons: lessons.version } };
      }
      return {
        skill: skill.body,
        analyserSkill: analyserSkill.body,
        lessons: lessons.lessons,
        server: [],
        versions: { skill: skill.version, analyserSkill: analyserSkill.version, lessons: lessons.version },
      };
    },
  };
}

const isNotFound = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT';
