import { parseArgs } from 'node:util';
import type { Clock } from '../../shared/index.js';
import { errorReason } from '../../shared/index.js';
import type { CommandInfo, Registry, TerminalSettings } from '../registry.js';
import type { FactoryProgress } from '../ui/factory-progress.js';
import { DEFAULT_REDRAW_INTERVAL_MS } from '../ui/live-view.js';
import { commandLine } from './command-line.js';
import { createEventQueue } from './event-queue.js';

export type Job = {
  readonly id: string;
  readonly server?: string;  // the server folder's name, when the command takes --server
  readonly argv: readonly string[];
  readonly commandLine: string;
  readonly status: 'running' | 'done';
  readonly exitCode?: number;
  readonly result?: unknown;  // the command's JSON line, parsed
  readonly stderr: readonly string[];
  readonly startedAt: string;
  readonly endedAt?: string;
};

export type JobEvent =
  | { readonly type: 'stderr'; readonly line: string }
  | { readonly type: 'progress'; readonly state: FactoryProgress }
  | { readonly type: 'done'; readonly job: Job };

export type StartRequest = { readonly argv: readonly string[]; readonly confirm?: string | undefined };

export type Refusal = { readonly status: 400 | 403 | 404 | 409; readonly message: string };

export type JobRunner = {
  readonly start: (request: StartRequest) => Promise<{ readonly job: Job } | Refusal>;
  readonly get: (id: string) => Job | undefined;
  readonly events: (id: string) => AsyncIterable<JobEvent> | undefined;  // what happened so far, then live, until done
  readonly whenDone: (id: string) => Promise<Job> | undefined;
};

export type JobRunnerDeps = {
  readonly clock: Clock;
  readonly newId: () => string;
  readonly serverFolderOf: (path: string) => Promise<string | undefined>;  // the folder's name when the path is one under --servers
  readonly stderr: (line: string) => void;  // the ui command's own, for a stack the page never sees
};

export const MAX_JOBS = 50;

// Jobs never write to a terminal: their stdout is the JSON line, their stderr the page's log.
const NO_TERMINAL: TerminalSettings = { isTty: false, stdoutIsTty: false, columns: 80, stdoutColumns: 80, colour: false };

type Values = Readonly<Record<string, string | boolean | readonly string[] | undefined>>;

const valuesOf = (info: CommandInfo, argv: readonly string[]): Values =>
  parseArgs({ args: [...argv], options: { ...info.options }, strict: true, allowPositionals: false }).values as Values;

function stringsOf(value: Values[string]): readonly string[] {
  if (typeof value === 'string') return [value];
  return typeof value === 'object' ? value : [];
}

const needsConfirm = (info: CommandInfo, values: Values): boolean =>
  info.confirm === 'always' || (info.confirm !== undefined && values[info.confirm.unless] !== true);

function parseResult(stdout: readonly string[]): unknown {
  const last = stdout.at(-1);
  if (last === undefined) return undefined;
  try {
    return JSON.parse(last) as unknown;
  } catch {
    return undefined;
  }
}

// progress is the newest state; sentAt is when one was last sent, and whether the newest was.
type Entry = {
  job: Job;
  readonly servers: readonly string[];
  readonly listeners: Set<(event: JobEvent) => void>;
  readonly done: Promise<Job>;
  progress?: { readonly state: FactoryProgress; readonly sent: boolean; readonly sentAt?: number };
};

export function createJobRunner(commands: Registry, deps: JobRunnerDeps): JobRunner {
  const jobs = new Map<string, Entry>();

  const busy = (servers: readonly string[]): boolean => [...jobs.values()].some((entry) => entry.job.status === 'running' && entry.servers.some((server) => servers.includes(server)));

  const forget = (): void => {
    const done = [...jobs.values()].filter((entry) => entry.job.status === 'done');
    for (const entry of done.slice(0, Math.max(0, jobs.size - MAX_JOBS))) jobs.delete(entry.job.id);
  };

  const emit = (entry: Entry, event: JobEvent): void => {
    for (const listener of entry.listeners) listener(event);
  };

  async function check({ argv, confirm }: StartRequest): Promise<{ readonly servers: readonly string[] } | Refusal> {
    const [name, ...args] = argv;
    const command = name === undefined ? undefined : commands[name];
    if (command === undefined) return { status: 404, message: `Unknown command: ${name ?? '(none)'}` };
    if (command.info.cliOnly === true) return { status: 403, message: `${command.info.name} runs only from the CLI` };
    if (!command.parses(args)) return { status: 400, message: command.info.usage };
    const values = valuesOf(command.info, args);
    const paths = stringsOf(values.server);
    const servers = await Promise.all(paths.map((path) => deps.serverFolderOf(path)));
    if (servers.some((server) => server === undefined)) return { status: 403, message: '--server must be a server folder under --servers' };
    const named = servers.filter((server) => server !== undefined);
    if (needsConfirm(command.info, values)) {
      const expected = named[0] ?? stringsOf(values.agent)[0];
      if (expected === undefined || confirm !== expected) return { status: 403, message: `${command.info.name} leaves this machine: confirm by typing ${expected === undefined ? 'its target' : `"${expected}"`}` };
    }
    return { servers: named };
  }

  // At most one progress event each DEFAULT_REDRAW_INTERVAL_MS, as the terminal redraws. The newest is always sent before done.
  const progress = (entry: Entry, state: FactoryProgress): void => {
    const now = deps.clock().getTime();
    const sentAt = entry.progress?.sentAt;
    const send = sentAt === undefined || now - sentAt >= DEFAULT_REDRAW_INTERVAL_MS;
    entry.progress = send ? { state, sent: true, sentAt: now } : { state, sent: false, sentAt };
    if (send) emit(entry, { type: 'progress', state });
  };

  async function run(entry: Entry, args: readonly string[], name: string): Promise<Job> {
    const stdout: string[] = [];
    const stderr = (line: string): void => {
      entry.job = { ...entry.job, stderr: [...entry.job.stderr, line] };
      emit(entry, { type: 'stderr', line });
    };
    let exitCode: number;
    try {
      const io = { stdout: (line: string) => stdout.push(line), stderr, terminal: NO_TERMINAL, progress: (state: FactoryProgress) => { progress(entry, state); } };
      exitCode = await (commands[name]?.run(args, io) ?? Promise.resolve(1));
    } catch (error) {
      deps.stderr(error instanceof Error && error.stack !== undefined ? error.stack : errorReason(error));
      stderr(errorReason(error));
      exitCode = 1;
    }
    if (entry.progress?.sent === false) emit(entry, { type: 'progress', state: entry.progress.state });
    const result = parseResult(stdout);
    entry.job = { ...entry.job, status: 'done', exitCode, ...(result === undefined ? {} : { result }), endedAt: deps.clock().toISOString() };
    emit(entry, { type: 'done', job: entry.job });
    entry.listeners.clear();
    return entry.job;
  }

  return {
    start: async (request) => {
      const checked = await check(request);
      if ('status' in checked) return checked;
      if (busy(checked.servers)) return { status: 409, message: `${checked.servers.join(', ')} already has a running job` };
      const [name = '', ...args] = request.argv;
      const job: Job = {
        id: deps.newId(),
        ...(checked.servers[0] === undefined ? {} : { server: checked.servers[0] }),
        argv: request.argv,
        commandLine: commandLine(request.argv),
        status: 'running',
        stderr: [],
        startedAt: deps.clock().toISOString(),
      };
      let resolveDone: (job: Job) => void = () => undefined;
      const entry: Entry = { job, servers: checked.servers, listeners: new Set(), done: new Promise((resolve) => (resolveDone = resolve)) };
      jobs.set(job.id, entry);
      forget();
      void run(entry, args, name).then(resolveDone);
      return { job };
    },
    get: (id) => jobs.get(id)?.job,
    whenDone: (id) => jobs.get(id)?.done,
    events: (id) => {
      const entry = jobs.get(id);
      if (entry === undefined) return undefined;
      let seen = entry.progress?.state;  // sent below as the latest, so the flush before done needn't send it again
      const listener = (event: JobEvent): void => {
        if (event.type === 'progress' && event.state === seen) return;
        if (event.type === 'progress') seen = event.state;
        queue.push(event);
        if (event.type === 'done') queue.end();
      };
      const queue = createEventQueue<JobEvent>(() => entry.listeners.delete(listener));
      for (const line of entry.job.stderr) queue.push({ type: 'stderr', line });
      if (entry.progress !== undefined) queue.push({ type: 'progress', state: entry.progress.state });
      if (entry.job.status === 'done') {
        queue.push({ type: 'done', job: entry.job });
        queue.end();
      } else {
        entry.listeners.add(listener);
      }
      return queue;
    },
  };
}
