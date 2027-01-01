import { expect, test } from 'vitest';
import { findProblems } from './check.mjs';

const used = "t('a')";

test('accepts complete catalogs', () => {
  const catalogs = { uz: { a: 'oʻyin {n}' }, ru: { a: '{n} игра' }, en: { a: "player's {n}" } };
  expect(findProblems(catalogs, used)).toEqual([]);
});

test('reports missing and empty keys', () => {
  expect(findProblems({ uz: { a: 'x' }, ru: { a: ' ' }, en: {} }, used)).toEqual([
    'ru: empty "a"',
    'en: missing "a"',
  ]);
});

test('reports unused keys and different placeholders', () => {
  expect(findProblems({ uz: { ab: '{n} ms' }, en: { ab: 'ms' } }, used)).toEqual([
    'all: different placeholders in "ab"',
    'all: unused "ab"',
  ]);
});

test.each(["o'yin", 'Oʼyin', 'tog‘', 'yoʻl va g’isht'])('rejects the wrong letter in %s', (a) => {
  expect(findProblems({ uz: { a } }, used)).toHaveLength(1);
});
