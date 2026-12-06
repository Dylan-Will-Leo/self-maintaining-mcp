// npm run rules:stale -- [--settings <adapt.yaml>] [--max-age-days <n>]: lists the analyser sections whose provenance wasn't
// reviewed within the limit. Informational: it exits 0 whatever it finds.
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { listStaleRules, parseAdaptSettings } from '../src/mcp/index.js';

const MAX_AGE_DAYS = 180;

const { values } = parseArgs({ options: { settings: { type: 'string', default: 'config/adapt.yaml' }, 'max-age-days': { type: 'string' } }, strict: true });
const maxAgeDays = values['max-age-days'] === undefined ? MAX_AGE_DAYS : Number(values['max-age-days']);
if (!Number.isInteger(maxAgeDays) || maxAgeDays < 0) {
  console.error('Usage: npm run rules:stale -- [--settings <adapt.yaml>] [--max-age-days <n>]');
  process.exit(2);
}

const settings = parseAdaptSettings(await readFile(values.settings, 'utf8'));
const stale = listStaleRules(settings, () => new Date(), maxAgeDays);
if (stale.length === 0) process.stdout.write(`Every analyser section was reviewed in the last ${maxAgeDays} days.\n`);
for (const { analyser, reviewed, ageDays } of stale) {
  process.stdout.write(`${analyser}: reviewed ${reviewed}, ${ageDays} days ago. Basis: ${settings.analysers[analyser as keyof typeof settings.analysers].provenance.basis.join('; ')}\n`);
}
