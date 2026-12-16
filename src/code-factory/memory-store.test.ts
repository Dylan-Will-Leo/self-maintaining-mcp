import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MEMORY_FIXTURE_ROOT } from '../../test/fixtures.js';
import { createFileMemoryStore, InvalidMemoryFile, parseExampleFile, parseLessonsFile, parseMemoryFile, renderExampleFile, renderLessonsFile } from './memory-store.js';

const MEMORY = resolve(import.meta.dirname, '../../memory');

const memoryFiles = (await readdir(join(MEMORY, 'agents'), { recursive: true }))
  .filter((file) => file.endsWith('.md'))
  .map((file) => `agents/${file.replaceAll('\\', '/')}`)
  .toSorted();

const frontmatter = (fields: string, body = '# Body\n'): string => `---\n${fields}\n---\n\n${body}`;

describe('memory files', () => {
  it.each(memoryFiles)('parseMemoryFile_%s_parses', async (file) => {
    const text = await readFile(join(MEMORY, file), 'utf8');

    expect(() => parseMemoryFile(file, text)).not.toThrow();
  });
});

describe('createFileMemoryStore', () => {
  const roots: string[] = [];

  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  const aMemoryRoot = async (files: Record<string, string>): Promise<string> => {
    const root = await mkdtemp(join(tmpdir(), 'memory-'));
    roots.push(root);
    for (const [file, text] of Object.entries(files)) {
      await mkdir(dirname(join(root, file)), { recursive: true });
      await writeFile(join(root, file), text);
    }
    return root;
  };

  const aSkill = frontmatter('name: tool-design\nversion: 2\ndescription: Fixes tool design findings', '# tool-design\n');
  const someLessons = (lessons = 'lessons: []') => frontmatter(`name: tool-design lessons\nversion: 3\ndescription: Learned rules\n${lessons}`, '');

  it('load_toolDesignWithToolSchema_returnsSkillPlaybookLessonsAndVersions', async () => {
    const memory = await createFileMemoryStore(MEMORY).load('tool-design', 'orders', 'tool-schema');

    expect(memory).toEqual({
      skill: expect.stringContaining('# tool-design'),
      analyserSkill: expect.stringContaining('# tool-schema'),
      lessons: [],
      server: [],
      versions: { skill: 1, analyserSkill: 1, lessons: 1 },
    });
  });

  it.each(['tool-performance', 'overused-tools'] as const)('load_toolPerformanceWith %s_returnsItsPlaybook', async (analyser) => {
    const memory = await createFileMemoryStore(MEMORY).load('tool-performance', 'orders', analyser);

    expect(memory).toEqual({
      skill: expect.stringContaining('# tool-performance'),
      analyserSkill: expect.stringContaining(`# ${analyser}`),
      lessons: [],
      server: [],
      versions: { skill: 1, analyserSkill: 1, lessons: 1 },
    });
  });

  it.each(['expired-permissions', 'dangerous-permissions', 'unused-permissions', 'api-keys', 'middleware-audit', 'transport-exposure'] as const)(
    'load_accessControlWith %s_returnsItsPlaybook',
    async (analyser) => {
      const memory = await createFileMemoryStore(MEMORY).load('access-control', 'orders', analyser);

      expect(memory).toEqual({
        skill: expect.stringContaining('# access-control'),
        analyserSkill: expect.stringContaining(`# ${analyser}`),
        lessons: [],
        server: [],
        versions: { skill: 1, analyserSkill: analyser === 'transport-exposure' ? 3 : 1, lessons: 1 },
      });
    },
  );

  it.each(['input-injection', 'secret-exposure', 'prompt-injection'] as const)('load_securityHardeningWith %s_returnsItsPlaybook', async (analyser) => {
    const memory = await createFileMemoryStore(MEMORY).load('security-hardening', 'orders', analyser);

    expect(memory).toEqual({
      skill: expect.stringContaining('# security-hardening'),
      analyserSkill: expect.stringContaining(`# ${analyser}`),
      lessons: [],
      server: [],
      versions: { skill: 1, analyserSkill: 1, lessons: 1 },
    });
  });

  it.each([
    'removed-operations',
    'breaking-requests',
    'breaking-responses',
    'auth-changes',
    'deprecated-operations',
    'renamed-operations',
    'changelog-review',
    'spec-drift',
    'deprecation-headers',
  ] as const)('load_apiCompatibilityWith %s_returnsItsPlaybook', async (analyser) => {
    const memory = await createFileMemoryStore(MEMORY).load('api-compatibility', 'orders', analyser);

    expect(memory).toEqual({
      skill: expect.stringContaining('# api-compatibility'),
      analyserSkill: expect.stringContaining(`# ${analyser}`),
      lessons: [],
      server: [],
      versions: { skill: 1, analyserSkill: 1, lessons: 1 },
    });
  });

  it.each(['new-operations', 'new-fields', 'undocumented-operations'] as const)('load_apiCoverageWith %s_returnsItsPlaybook', async (analyser) => {
    const memory = await createFileMemoryStore(MEMORY).load('api-coverage', 'orders', analyser);

    expect(memory).toEqual({
      skill: expect.stringContaining('# api-coverage'),
      analyserSkill: expect.stringContaining(`# ${analyser}`),
      lessons: [],
      server: [],
      versions: { skill: 1, analyserSkill: 1, lessons: 1 },
    });
  });

  it('load_analyserWithNoPlaybook_returnsNoAnalyserSkill', async () => {
    const memory = await createFileMemoryStore(MEMORY).load('tool-design', 'orders', 'tool-naming');

    expect(memory).toEqual({
      skill: expect.stringContaining('# tool-design'),
      lessons: [],
      server: [],
      versions: { skill: 1, lessons: 1 },
    });
  });

  it('load_skillFile_returnsBodyWithoutFrontmatter', async () => {
    const root = await aMemoryRoot({ 'agents/tool-design/SKILL.md': aSkill, 'agents/tool-design/lessons.md': someLessons() });

    const memory = await createFileMemoryStore(root).load('tool-design', 'orders');

    expect(memory).toEqual({ skill: '# tool-design\n', lessons: [], server: [], versions: { skill: 2, lessons: 3 } });
  });

  it('load_lessonsFileWithLessons_returnsLessons', async () => {
    const lessons = 'lessons:\n  - id: l1\n    text: Keep descriptions to one line.\n    sources: [trace-1, trace-2]\n    addedIn: 3';
    const root = await aMemoryRoot({ 'agents/tool-design/SKILL.md': aSkill, 'agents/tool-design/lessons.md': someLessons(lessons) });

    const memory = await createFileMemoryStore(root).load('tool-design', 'orders');

    expect(memory.lessons).toEqual([{ id: 'l1', text: 'Keep descriptions to one line.', sources: ['trace-1', 'trace-2'], addedIn: 3 }]);
  });

  it.each([
    ['no frontmatter', '# tool-design\n', 'frontmatter'],
    ['a version that is not a number', frontmatter('name: tool-design\nversion: one\ndescription: Fixes tool design findings'), 'version'],
    ['no description', frontmatter('name: tool-design\nversion: 1'), 'description'],
    ['frontmatter that is not YAML', frontmatter('name: [tool-design'), 'YAML'],
  ])('load_skillWith %s_throwsInvalidMemoryFileNamingFileAndPath', async (_case, skill, detail) => {
    const root = await aMemoryRoot({ 'agents/tool-design/SKILL.md': skill, 'agents/tool-design/lessons.md': someLessons() });

    const load = createFileMemoryStore(root).load('tool-design', 'orders');

    await expect(load).rejects.toThrow(InvalidMemoryFile);
    await expect(load).rejects.toThrow(/agents\/tool-design\/SKILL\.md/);
    await expect(load).rejects.toThrow(detail);
  });

  it('load_lessonWithNoSources_throwsInvalidMemoryFile', async () => {
    const lessons = 'lessons:\n  - id: l1\n    text: Keep descriptions to one line.\n    addedIn: 3';
    const root = await aMemoryRoot({ 'agents/tool-design/SKILL.md': aSkill, 'agents/tool-design/lessons.md': someLessons(lessons) });

    await expect(createFileMemoryStore(root).load('tool-design', 'orders')).rejects.toThrow(/agents\/tool-design\/lessons\.md[\s\S]*sources/);
  });

  describe('server memory', () => {
    it.each([
      ['tool-design', 'Every tool is registered with `server.registerTool`'],
      ['reviewer', 'Maintainers reject a change to a tool'],
    ] as const)('load_%sOnOrders_returnsOnlyItsEntryAndTheIndexVersion', async (agent, entry) => {
      const memory = await createFileMemoryStore(MEMORY_FIXTURE_ROOT).load(agent, 'orders');

      expect(memory).toEqual({
        skill: `# ${agent}\n`,
        lessons: [],
        server: [expect.stringContaining(entry)],
        versions: { skill: 1, lessons: 1, server: 2 },
      });
    });

    it('load_agentNoEntryNames_returnsNoServerMemoryButTheIndexVersion', async () => {
      const root = await aMemoryRoot({
        'agents/tool-design/SKILL.md': aSkill,
        'agents/tool-design/lessons.md': someLessons(),
        'servers/orders/INDEX.md': anIndex('- [Review](review.md) — agents: reviewer — review rules'),
        'servers/orders/review.md': anEntry('reviewer'),
      });

      const memory = await createFileMemoryStore(root).load('tool-design', 'orders');

      expect(memory).toEqual({ skill: '# tool-design\n', lessons: [], server: [], versions: { skill: 2, lessons: 3, server: 1 } });
    });

    it('load_serverWithNoFolder_returnsNoServerMemory', async () => {
      const memory = await createFileMemoryStore(MEMORY_FIXTURE_ROOT).load('tool-design', 'billing');

      expect(memory).toEqual({ skill: '# tool-design\n', lessons: [], server: [], versions: { skill: 1, lessons: 1 } });
    });

    it('load_entryShortAgentsList_returnsEntryBodyWithoutFrontmatter', async () => {
      const root = await aMemoryRoot({
        'agents/tool-design/SKILL.md': aSkill,
        'agents/tool-design/lessons.md': someLessons(),
        'servers/orders/INDEX.md': anIndex('- [Layout](layout.md) — agents: tool-design, reviewer — repo layout'),
        'servers/orders/layout.md': anEntry('tool-design, reviewer', 'Tools live in src/tools/.\n'),
      });

      const memory = await createFileMemoryStore(root).load('tool-design', 'orders');

      expect(memory.server).toEqual(['Tools live in src/tools/.\n']);
    });

    it.each([
      ['a missing file', '- [Layout](missing.md) — agents: tool-design — repo layout', 'servers/orders/missing.md'],
      ['agents that differ from the file', '- [Layout](layout.md) — agents: tool-design, reviewer — repo layout', 'servers/orders/layout.md'],
      ['an unknown agent', '- [Layout](layout.md) — agents: tool-design, orchestrator — repo layout', 'servers/orders/INDEX.md'],
      ['a line that is not an entry', '- layout.md for tool-design', 'servers/orders/INDEX.md'],
      ['a file outside the server folder', '- [Layout](../billing/layout.md) — agents: tool-design — repo layout', 'servers/orders/INDEX.md'],
    ])('load_indexLineWith %s_throwsInvalidMemoryFile', async (_case, line, file) => {
      const root = await aMemoryRoot({
        'agents/tool-design/SKILL.md': aSkill,
        'agents/tool-design/lessons.md': someLessons(),
        'servers/orders/INDEX.md': anIndex(line),
        'servers/orders/layout.md': anEntry('tool-design'),
        'servers/billing/layout.md': anEntry('tool-design'),
      });

      const load = createFileMemoryStore(root).load('tool-design', 'orders');

      await expect(load).rejects.toThrow(InvalidMemoryFile);
      await expect(load).rejects.toThrow(file);
    });

    it.each(['..', '../orders', 'orders/../orders', ''])('load_serverName %j_throwsInvalidMemoryFile', async (server) => {
      await expect(createFileMemoryStore(MEMORY_FIXTURE_ROOT).load('tool-design', server)).rejects.toThrow(InvalidMemoryFile);
    });
  });
});

describe('worked examples', () => {
  const roots: string[] = [];

  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  it('load_toolDesignWithToolSchema_returnsTheExampleForToolSchemaAndItsVersion', async () => {
    const memory = await createFileMemoryStore(MEMORY_FIXTURE_ROOT).load('tool-design', 'billing', 'tool-schema');

    expect(memory.example).toContain("+    inputSchema: { id: z.string().describe('The order id");
    expect(memory.example).not.toContain('analyser: tool-schema');
    expect(memory.versions).toEqual({ skill: 1, lessons: 1, example: 2 });
  });

  it.each([['another analyser', 'tool-naming'], ['no analyser', undefined]] as const)('load_%s_returnsNoExample', async (_, analyser) => {
    const memory = await createFileMemoryStore(MEMORY_FIXTURE_ROOT).load('tool-design', 'billing', analyser);

    expect(memory.example).toBeUndefined();
    expect(memory.versions.example).toBeUndefined();
  });

  it('load_exampleNamingAnotherAnalyser_throwsInvalidMemoryFile', async () => {
    const root = await mkdtemp(join(tmpdir(), 'memory-'));
    roots.push(root);
    await cp(MEMORY_FIXTURE_ROOT, root, { recursive: true });
    const file = join(root, 'agents/tool-design/examples/tool-schema.md');
    await writeFile(file, (await readFile(file, 'utf8')).replace('analyser: tool-schema', 'analyser: tool-naming'));

    await expect(createFileMemoryStore(root).load('tool-design', 'billing', 'tool-schema')).rejects.toThrow(/agents\/tool-design\/examples\/tool-schema\.md.*tool-naming/);
  });

  it('renderExampleFile_example_parsesBackToTheSameFile', () => {
    const file = { name: 'tool-design example for tool-schema', version: 1, description: 'fix(get_order): tool-schema', analyser: 'tool-schema', sources: ['0123456789abcdef'] };

    expect(parseExampleFile('agents/tool-design/examples/tool-schema.md', renderExampleFile(file, 'A worked example.\n'))).toEqual({ ...file, body: 'A worked example.\n' });
  });
});

const anIndex = (...lines: string[]): string => frontmatter('name: orders server memory\nversion: 1\ndescription: The orders repo', `# orders\n\n${lines.join('\n')}\n`);

const anEntry = (agents: string, body = 'A fact.\n'): string => frontmatter(`name: an entry\nversion: 1\ndescription: A fact about orders\nagents: [${agents}]`, body);

describe('lessons files', () => {
  const lessons = [
    { id: 'describe-params', text: 'Describe every parameter, saying what values it takes.', sources: ['0123456789abcdef', 'fedcba9876543210'], addedIn: 2 },
  ];

  it('renderLessonsFile_lessons_parsesBackToTheSameFile', () => {
    const file = { name: 'tool-design lessons', version: 2, description: 'Lessons for tool-design.', lessons };

    expect(parseLessonsFile('agents/tool-design/lessons.md', renderLessonsFile(file))).toEqual({ ...file, body: '' });
  });

  it('parseLessonsFile_overTheCap_throwsInvalidMemoryFile', () => {
    const tooMany = Array.from({ length: 51 }, (_, i) => ({ ...lessons[0], id: `lesson-${i}` }));
    const text = renderLessonsFile({ name: 'x lessons', version: 1, description: 'Too many.', lessons: [] }).replace('lessons: []', `lessons: ${JSON.stringify(tooMany)}`);

    expect(() => parseLessonsFile('agents/x/lessons.md', text)).toThrow(InvalidMemoryFile);
  });
});
