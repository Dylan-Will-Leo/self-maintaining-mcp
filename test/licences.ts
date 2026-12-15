import { z } from 'zod';

export type Disallowed = { readonly name: string; readonly version: string; readonly licence: string };

const LicenceEntrySchema = z.union([z.string(), z.object({ type: z.string() }).transform((entry) => entry.type)]);

// npm's `license` is an SPDX expression. Old packages use a { type } object or a `licenses` array instead.
const PackageLicenceSchema = z.object({ license: LicenceEntrySchema.optional(), licenses: z.array(LicenceEntrySchema).optional() });

const PackageSchema = z.object({ name: z.string(), version: z.string() });

export function licenceOf(pkg: unknown): string {
  const parsed = PackageLicenceSchema.safeParse(pkg);
  if (!parsed.success) return 'UNKNOWN';
  const { license, licenses } = parsed.data;
  if (license !== undefined) return license;
  if (licenses === undefined || licenses.length === 0) return 'UNKNOWN';
  return licenses.length === 1 ? (licenses[0] ?? 'UNKNOWN') : `(${licenses.join(' OR ')})`;
}

// Any OR alternative may be chosen; every AND term must be allowed. Nested parentheses are flattened, which is strict
// enough for the expressions npm packages use.
export function isAllowedLicence(expression: string, allowed: readonly string[]): boolean {
  const flat = expression.replaceAll(/[()]/g, '').trim();
  return flat.split(/\s+OR\s+/).some((alternative) => alternative.split(/\s+AND\s+/).every((term) => allowed.includes(term.trim())));
}

export function disallowedLicences(packages: readonly unknown[], allowed: readonly string[]): Disallowed[] {
  return packages.flatMap((pkg) => {
    const { name, version } = PackageSchema.parse(pkg);
    const licence = licenceOf(pkg);
    return isAllowedLicence(licence, allowed) ? [] : [{ name, version, licence }];
  });
}
