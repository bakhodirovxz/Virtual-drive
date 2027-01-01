import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const LOCALES = ['uz', 'ru', 'en'];

/** Returns one line per problem: missing keys, empty values, wrong Uzbek apostrophes. */
export function findProblems(catalogs) {
  const keys = new Set(Object.values(catalogs).flatMap(Object.keys));
  const problems = [];
  for (const [locale, messages] of Object.entries(catalogs)) {
    for (const key of keys) {
      const text = messages[key];
      if (text === undefined) problems.push(`${locale}: missing "${key}"`);
      else if (typeof text !== 'string' || text.trim() === '')
        problems.push(`${locale}: empty "${key}"`);
      // oʻ and gʻ need U+02BB, not a keyboard apostrophe or a quotation mark.
      else if (locale === 'uz' && /[og]['`´‘’ʼ]/i.test(text))
        problems.push(`uz: use ʻ (U+02BB) in oʻ and gʻ: "${key}"`);
    }
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = (locale) =>
    JSON.parse(readFileSync(new URL(`./${locale}.json`, import.meta.url), 'utf8'));
  const problems = findProblems(Object.fromEntries(LOCALES.map((l) => [l, read(l)])));
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
  console.log('i18n: ok');
}
