import { writeFile } from 'node:fs/promises';
import {
  REPORT_FIXTURES,
  reportFixturePath,
  runAdaptOnReportFixture,
  runSpecAgentOnReportFixture,
  SPEC_REPORT_FIXTURES,
  specReportFixturePath,
} from '../../../test/fixtures.js';

const asJson = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

for (const name of REPORT_FIXTURES) {
  await writeFile(reportFixturePath(name), asJson(await runAdaptOnReportFixture(name)), 'utf8');
}
for (const name of SPEC_REPORT_FIXTURES) {
  await writeFile(specReportFixturePath(name), asJson(await runSpecAgentOnReportFixture(name)), 'utf8');
}
