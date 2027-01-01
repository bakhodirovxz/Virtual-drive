import { expect, test } from 'vitest';
import { detectLocale, translate } from './index';

test('uses the first supported browser language', () => {
  expect(detectLocale(['de-DE', 'ru-RU', 'en'])).toBe('ru');
});

test('falls back to Uzbek', () => {
  expect(detectLocale([])).toBe('uz');
  expect(detectLocale(['de', 'fr-FR'])).toBe('uz');
});

test('translates a key', () => {
  expect(translate('en', 'app.title')).toBe('Tashkent Region');
});
