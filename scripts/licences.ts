// npm run licences: fails when a production dependency's licence isn't on the allowlist. Run after npm ci.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { disallowedLicences } from '../test/licences.js';

// PSF-2.0: argparse, through js-yaml. Permissive, and compatible with every licence above.
const ALLOWED_LICENCES = ['MIT', 'Apache-2.0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'PSF-2.0'];

const { stdout } = await promisify(execFile)('npm', ['ls', '--omit=dev', '--all', '--parseable'], { maxBuffer: 16 * 1024 * 1024, shell: process.platform === 'win32' });
const [, ...dependencyFolders] = [...new Set(stdout.trim().split('\n'))];  // the first line is this package
const packages = await Promise.all(dependencyFolders.map(async (folder) => JSON.parse(await readFile(join(folder, 'package.json'), 'utf8')) as unknown));
const disallowed = disallowedLicences(packages, ALLOWED_LICENCES);

for (const { name, version, licence } of disallowed) process.stderr.write(`${name}@${version}: ${licence} is not allowed\n`);
process.stdout.write(`${packages.length} production dependencies, ${disallowed.length} with a licence outside ${ALLOWED_LICENCES.join(', ')}\n`);
process.exitCode = disallowed.length === 0 ? 0 : 1;
