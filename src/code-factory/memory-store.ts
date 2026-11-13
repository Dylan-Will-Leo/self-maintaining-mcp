import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { z } from 'zod';
import { errorReason } from '../shared/index.js';
import { type AgentName, type RoutedAnalyserName, SPECIALIST_NAMES } from './routing.js';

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

export const MAX_LESSONS = 50;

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
export type LessonsFile = z.infer<typeof LessonsFileSchema>;

// server is the version of the server's INDEX.md. Absent when the server has no memory folder.
export type MemoryVersions = { readonly skill: number; readonly analyserSkill?: number; readonly lessons: number; readonly server?: number };

export type AgentMemory = {
  readonly skill: string;
  readonly analyserSkill?: string;
  readonly lessons: readonly Lesson[];
  readonly server: readonly string[];  // the INDEX.md entries marked for this agent
  readonly versions: MemoryVersions;
};

// The orchestrator is code and has no memory.
export type MemoryAgent = Exclude<AgentName, 'orchestrator'>;

const MemoryAgentSchema = z.enum(['tester', 'reviewer', ...SPECIALIST_NAMES] satisfies MemoryAgent[]);

const ServerEntryFileSchema = MemoryFileSchema.extend({ agents: z.array(MemoryAgentSchema).min(1) });

// - [Title](file.md) — agents: tool-design, reviewer — one-line hook
const INDEX_ENTRY = /^- \[[^\]]+\]\(([\w.-]+\.md)\) — agents: ([^—]+?) — \S.*$/;

type IndexEntry = { readonly file: string; readonly agents: readonly MemoryAgent[] };

function parseIndexEntries(file: string, body: string): IndexEntry[] {
  return body
    .split(/\r?\n/)
    .filter((line) => line.startsWith('- '))
    .map((line) => {
      const match = INDEX_ENTRY.exec(line);
      if (match === null) throw new InvalidMemoryFile(file, `"${line}" is not "- [Title](file.md) — agents: a, b — hook"`);
      const agents = z.array(MemoryAgentSchema).safeParse((match[2] ?? '').split(',').map((agent) => agent.trim()));
      if (!agents.success) throw new InvalidMemoryFile(file, `"${line}" names an agent that has no memory`, { cause: agents.error });
      return { file: match[1] ?? '', agents: agents.data };
    });
}

const sameAgents = (a: readonly MemoryAgent[], b: readonly MemoryAgent[]): boolean => {
  const sorted = (agents: readonly MemoryAgent[]) => [...new Set(agents)].toSorted().join(',');
  return sorted(a) === sorted(b);
};

// The server name comes from a report, so it must stay one folder under servers/.
const isOneSegment = (server: string): boolean => server !== '' && server !== '.' && server !== '..' && !/[/\\]/.test(server);

export type MemoryStore = { load(agent: MemoryAgent, server: string, analyser?: RoutedAnalyserName): Promise<AgentMemory> };

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

/** Parses one file under `memory/`. `file` is its path from the memory root, used in errors and to pick the schema. */
export function parseMemoryFile(file: string, text: string): MemoryFile & { body: string } {
  return parseWith(file, text, basename(file) === 'lessons.md' ? LessonsFileSchema : MemoryFileSchema);
}

export const parseLessonsFile = (file: string, text: string): LessonsFile & { body: string } => parseWith(file, text, LessonsFileSchema);

export const renderLessonsFile = (file: LessonsFile): string => `---\n${stringifyYaml(file).trimEnd()}\n---\n`;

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

  const readAnalyserSkill = async (agent: MemoryAgent, analyser: RoutedAnalyserName | undefined) => {
    if (analyser === undefined) return undefined;
    try {
      return await read(`agents/${agent}/skills/${analyser}.md`, MemoryFileSchema);
    } catch (error) {
      if (isNotFound(error)) return undefined;
      throw error;
    }
  };

  const readEntry = async (file: string, agents: readonly MemoryAgent[]) => {
    let entry;
    try {
      entry = await read(file, ServerEntryFileSchema);
    } catch (error) {
      if (isNotFound(error)) throw new InvalidMemoryFile(file, 'is listed in INDEX.md but does not exist', { cause: error });
      throw error;
    }
    if (!sameAgents(entry.agents, agents)) throw new InvalidMemoryFile(file, `agents [${entry.agents.join(', ')}] differ from its INDEX.md line [${agents.join(', ')}]`);
    return entry.body;
  };

  const readServerMemory = async (agent: MemoryAgent, server: string) => {
    if (!isOneSegment(server)) throw new InvalidMemoryFile(`servers/${server}`, 'server name must be one folder name');
    const indexFile = `servers/${server}/INDEX.md`;
    let index;
    try {
      index = await read(indexFile, MemoryFileSchema);
    } catch (error) {
      if (isNotFound(error)) return undefined;
      throw error;
    }
    const entries = parseIndexEntries(indexFile, index.body).filter((entry) => entry.agents.includes(agent));
    const bodies = await Promise.all(entries.map((entry) => readEntry(`servers/${server}/${entry.file}`, entry.agents)));
    return { entries: bodies, version: index.version };
  };

  return {
    async load(agent, server, analyser) {
      const [skill, analyserSkill, lessons, serverMemory] = await Promise.all([
        read(`agents/${agent}/SKILL.md`, MemoryFileSchema),
        readAnalyserSkill(agent, analyser),
        read(`agents/${agent}/lessons.md`, LessonsFileSchema),
        readServerMemory(agent, server),
      ]);
      return {
        skill: skill.body,
        ...(analyserSkill === undefined ? {} : { analyserSkill: analyserSkill.body }),
        lessons: lessons.lessons,
        server: serverMemory?.entries ?? [],
        versions: {
          skill: skill.version,
          ...(analyserSkill === undefined ? {} : { analyserSkill: analyserSkill.version }),
          lessons: lessons.version,
          ...(serverMemory === undefined ? {} : { server: serverMemory.version }),
        },
      };
    },
  };
}

const isNotFound = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT';
