// npm run rules:watch -- [--settings <adapt.yaml>]: compares the newest published MCP spec version with the versions the
// analysers' provenance cites, and prints the result as JSON. Exits 1 only when the versions can't be read.
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { checkMcpSpecVersions, parseAdaptSettings } from '../src/mcp/index.js';

const TIMEOUT_MS = 10_000;

const { values } = parseArgs({ options: { settings: { type: 'string', default: 'config/adapt.yaml' } }, strict: true });
const settings = parseAdaptSettings(await readFile(values.settings, 'utf8'));
const result = await checkMcpSpecVersions(settings, { fetch, timeoutMs: TIMEOUT_MS });
process.stdout.write(`${JSON.stringify(result)}\n`);
if ('error' in result) process.exitCode = 1;
