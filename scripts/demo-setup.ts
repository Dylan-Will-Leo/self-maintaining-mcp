// npm run demo:setup -- --out <dir>: builds the demo's repo and server folder, then prints the first demo step.
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { DemoOutNotEmpty, setUpDemo } from '../test/demo-setup.js';

const USAGE = 'Usage: npm run demo:setup -- --out <dir>';

const { values } = parseArgs({ options: { out: { type: 'string' } }, strict: true });
if (values.out === undefined) {
  console.error(USAGE);
  process.exit(2);
}

try {
  const { server, repo } = await setUpDemo(resolve(values.out));
  process.stdout.write(`Repo:   ${repo}\nServer: ${server}\n\nNext, record the changed API (see plans/PIPELINE/DEMO.md):\n\n`);
  process.stdout.write(`  node dist/bin.js collect-spec --spec fixtures/api/v2-required-field/openapi.yaml --ref demo-v2 --out ${server}/observations.jsonl\n`);
} catch (error) {
  console.error(error instanceof DemoOutNotEmpty ? error.message : error);
  process.exit(1);
}
