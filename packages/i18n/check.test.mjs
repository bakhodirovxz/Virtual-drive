import { expect, test } from 'vitest';
import { findProblems } from './check.mjs';

test('accepts complete catalogs', () => {
  expect(findProblems({ uz: { a: 'oʻyin' }, ru: { a: 'игра' }, en: { a: "player's" } })).toEqual(
    [],
  );
});

test('reports missing and empty keys', () => {
  expect(findProblems({ uz: { a: 'x' }, ru: { a: ' ' }, en: {} })).toEqual([
    'ru: empty "a"',
    'en: missing "a"',
  ]);
});

test.each(["o'yin", 'Oʼyin', 'tog‘', 'yoʻl va g’isht'])('rejects the wrong letter in %s', (a) => {
  expect(findProblems({ uz: { a } })).toHaveLength(1);
});
