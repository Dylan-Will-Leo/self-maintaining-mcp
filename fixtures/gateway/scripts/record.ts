import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createFakeApi, FAKE_PROBE_KEY, type FakeApi } from '../../../test/fake-api.js';
import { createRandom, type Random } from '../../logs/scripts/sessions.js';

const DAY = '2026-10-25';
const PRODUCTION = 'https://api.orders.example.test';
const PROBE_TAG = 'self-maintaining-mcp';

const CALLERS = [
  { username: 'alice', ip: '203.0.113.10' },
  { username: 'support-bot', ip: '203.0.113.20' },
] as const;

const CALLS = [
  { method: 'GET', uri: '/v1/orders?status=open&limit=2' },
  { method: 'GET', uri: '/v1/orders?status=shipped&customerEmail=fake-a%40example.test' },
  { method: 'GET', uri: '/v1/orders/ord_1001' },
  { method: 'GET', uri: '/v1/orders/ord_1002' },
  { method: 'GET', uri: '/v1/orders/ord_1003' },
  { method: 'POST', uri: '/v1/orders/ord_1001/refunds', body: '{"amountCents":500}' },
] as const;

type GatewayLine = {
  readonly timestamp: string;
  readonly client_ip: string;
  readonly consumer: { readonly username: string };
  readonly request: { readonly method: string; readonly uri: string; readonly headers: Readonly<Record<string, string>> };
  readonly response: { readonly status: number };
  readonly latencies: { readonly request: number };
};

const at = (hour: number, random: Random) =>
  `${DAY}T${String(hour).padStart(2, '0')}:${String(random.int(0, 59)).padStart(2, '0')}:${String(random.int(0, 59)).padStart(2, '0')}.000Z`;

async function sendThrough(api: FakeApi, call: (typeof CALLS)[number], isProbe: boolean): Promise<number> {
  const headers = { 'X-Api-Key': FAKE_PROBE_KEY, ...(isProbe ? { 'X-Probe': PROBE_TAG } : {}) };
  const body = 'body' in call ? { body: call.body, headers: { ...headers, 'Content-Type': 'application/json' } } : { headers };
  return (await api.fetch(`${PRODUCTION}${call.uri}`, { method: call.method, ...body })).status;
}

async function healthyLines(random: Random): Promise<GatewayLine[]> {
  const api = await createFakeApi('v1');
  const lines: GatewayLine[] = [];
  for (let hour = 0; hour < 24; hour += 1) {
    for (let i = random.int(6, 12); i > 0; i -= 1) {
      const call = CALLS[random.int(0, CALLS.length - 1)] ?? CALLS[0];
      const isProbe = random.chance(0.1);
      const caller = isProbe ? { username: 'self-maintaining-mcp-probe', ip: '198.51.100.5' } : (CALLERS[random.int(0, 1)] ?? CALLERS[0]);
      lines.push({
        timestamp: at(hour, random),
        client_ip: caller.ip,
        consumer: { username: caller.username },
        request: { method: call.method, uri: call.uri, headers: { 'user-agent': 'orders-mcp/1.0', ...(isProbe ? { 'x-probe': PROBE_TAG } : {}) } },
        response: { status: await sendThrough(api, call, isProbe) },
        latencies: { request: random.int(40, 250) },
      });
    }
  }
  return lines;
}

// The fake API only serves documented operations, so the undocumented endpoint's 200s are written directly.
function historyLines(random: Random): GatewayLine[] {
  return Array.from({ length: 24 }, (_, hour) => hour).flatMap((hour) =>
    Array.from({ length: random.int(1, 3) }, () => ({
      timestamp: at(hour, random),
      client_ip: CALLERS[0].ip,
      consumer: { username: CALLERS[0].username },
      request: { method: 'GET', uri: `/v1/orders/ord_100${random.int(1, 3)}/history`, headers: { 'user-agent': 'orders-mcp/1.0' } },
      response: { status: 200 },
      latencies: { request: random.int(60, 180) },
    })),
  );
}

const byTime = (a: GatewayLine, b: GatewayLine) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0);

export async function recordGatewayLogs(): Promise<Record<string, GatewayLine[]>> {
  const healthy = await healthyLines(createRandom(8));
  return { healthy: [...healthy].sort(byTime), 'undocumented-path': [...healthy, ...historyLines(createRandom(9))].sort(byTime) };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [name, lines] of Object.entries(await recordGatewayLogs())) {
    await writeFile(new URL(`../${name}.jsonl`, import.meta.url), lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
    console.error(`fixtures/gateway/${name}.jsonl: ${lines.length} lines`);
  }
}
