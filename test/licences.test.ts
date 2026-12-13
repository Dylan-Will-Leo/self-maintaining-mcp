import { describe, expect, it } from 'vitest';
import { disallowedLicences, isAllowedLicence, licenceOf } from './licences.js';

const ALLOWED = ['MIT', 'ISC', 'Apache-2.0'];

describe('licenceOf', () => {
  it.each([
    ['SpdxString', { license: 'MIT' }, 'MIT'],
    ['LegacyObject', { license: { type: 'ISC', url: 'https://example.test' } }, 'ISC'],
    ['LegacyArray', { licenses: [{ type: 'MIT' }, { type: 'Apache-2.0' }] }, '(MIT OR Apache-2.0)'],
    ['NoLicence', {}, 'UNKNOWN'],
    ['NotAnObject', 'not a package', 'UNKNOWN'],
  ])('licenceOf_%s_returnsItsExpression', (_, pkg, expected) => {
    expect(licenceOf(pkg)).toBe(expected);
  });
});

describe('isAllowedLicence', () => {
  it.each([
    ['MIT', true],
    ['GPL-3.0', false],
    ['(MIT OR GPL-3.0)', true],
    ['(GPL-3.0 OR AGPL-3.0)', false],
    ['(MIT AND ISC)', true],
    ['(MIT AND GPL-3.0)', false],
    ['UNKNOWN', false],
    ['SEE LICENSE IN LICENSE.md', false],
  ])('isAllowedLicence_%s_is%s', (expression, expected) => {
    expect(isAllowedLicence(expression, ALLOWED)).toBe(expected);
  });
});

describe('disallowedLicences', () => {
  it('disallowedLicences_onlyAllowedLicences_returnsNone', () => {
    const packages = [
      { name: 'a', version: '1.0.0', license: 'MIT' },
      { name: 'b', version: '2.0.0', license: 'ISC' },
    ];

    expect(disallowedLicences(packages, ALLOWED)).toEqual([]);
  });

  it('disallowedLicences_copyleftAndMissingLicences_namesEachPackage', () => {
    const packages = [
      { name: 'a', version: '1.0.0', license: 'MIT' },
      { name: 'b', version: '2.0.0', license: 'GPL-3.0' },
      { name: 'c', version: '3.0.0' },
    ];

    expect(disallowedLicences(packages, ALLOWED)).toEqual([
      { name: 'b', version: '2.0.0', licence: 'GPL-3.0' },
      { name: 'c', version: '3.0.0', licence: 'UNKNOWN' },
    ]);
  });
});
