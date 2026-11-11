import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { createMemorySink, scanForInjection, type UsageEvent, type UsageSink, withUsage } from '../../../src/mcp/index.js';
import {
  connectClient,
  createMcpFixture,
  FAKE_API_KEYS,
  fakeAuthenticate,
  loadAdaptSettingsFixture,
  loadConfigFixture,
} from '../../../test/fixtures.js';
import type { Scenario, Step } from './scenario.js';
import { SCENARIOS } from './scenarios.js';

const API_KEYS_BY_USER = new Map([...FAKE_API_KEYS].map(([apiKey, userId]) => [userId, apiKey]));

export async function recordScenario(scenario: Scenario): Promise<UsageEvent[]> {
  const { permissions } = await loadConfigFixture('healthy');
  const { rules } = (await loadAdaptSettingsFixture()).analysers['prompt-injection'];
  const memory = createMemorySink();
  let now = 0;
  let current: Step | undefined;
  const isTimedOut = () => current !== undefined && current.latencyMs > scenario.timeoutMs;

  const sink: UsageSink = {
    write: (event) => memory.write(isTimedOut() && event.errorCode === 'tool_error' ? { ...event, errorCode: 'timeout' } : event),
  };

  const beforeCall = () => {
    if (isTimedOut()) {
      now += scenario.timeoutMs;
      throw new Error(`Timed out after ${scenario.timeoutMs} ms`);
    }
    now += current?.latencyMs ?? 0;
  };

  const clients = new Map<string, Client>();
  const clientFor = async ({ sessionId, userId, clientName }: Step) => {
    const existing = clients.get(sessionId);
    if (existing) return existing;
    const server = withUsage(await createMcpFixture(scenario.server ?? 'healthy', { beforeCall }), {
      permissions,
      authenticate: fakeAuthenticate,
      sink,
      clock: () => new Date(now),
      scanOutput: (text) => scanForInjection(rules, text),
    });
    const apiKey = API_KEYS_BY_USER.get(userId);
    if (apiKey === undefined) throw new Error(`No fake API key for ${userId}`);
    const client = await connectClient(server, { apiKey, sessionId, clientName });
    clients.set(sessionId, client);
    return client;
  };

  try {
    for (const step of scenario.steps) {
      current = step;
      now = Date.parse(step.at);
      const client = await clientFor(step);
      await client.callTool({ name: step.tool, arguments: step.args });
    }
  } finally {
    await Promise.all([...clients.values()].map((client) => client.close()));
  }
  return [...memory.events];
}

async function recordAll() {
  for (const [name, scenario] of Object.entries(SCENARIOS)) {
    const events = await recordScenario(scenario);
    await writeFile(new URL(`../${name}.jsonl`, import.meta.url), events.map((event) => `${JSON.stringify(event)}\n`).join(''));
    console.error(`fixtures/logs/${name}.jsonl: ${events.length} events`);
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await recordAll();
}
