import { writeFile } from 'node:fs/promises';
import { REPORT_FIXTURES, reportFixturePath, runAdaptOnReportFixture } from '../../../test/fixtures.js';

for (const name of REPORT_FIXTURES) {
  await writeFile(reportFixturePath(name), `${JSON.stringify(await runAdaptOnReportFixture(name), null, 2)}\n`, 'utf8');
}
