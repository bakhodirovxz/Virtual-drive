import { expect, test } from 'vitest';
import { detectLocale, isLocale, translator } from './index';

test('uses the first supported browser language', () => {
  expect(detectLocale(['de-DE', 'ru-RU', 'en'])).toBe('ru');
});

test('falls back to Uzbek', () => {
  expect(detectLocale([])).toBe('uz');
  expect(detectLocale(['de', 'fr-FR'])).toBe('uz');
});

test('accepts only known locales', () => {
  expect(isLocale('ru')).toBe(true);
  expect(isLocale('de')).toBe(false);
  expect(isLocale(null)).toBe(false);
});

test('translates a key and fills placeholders', () => {
  expect(translator('en')('app.title')).toBe('Tashkent Region');
  expect(translator('ru')('unit.ms', { n: '16,7' })).toBe('16,7 мс');
});
