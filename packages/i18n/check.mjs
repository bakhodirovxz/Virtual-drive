import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const LOCALES = ['uz', 'ru', 'en'];
const placeholders = (text) => (text.match(/\{\w+\}/g) ?? []).sort().join();

/**
 * Returns one line per problem: missing, empty and unused keys, different placeholders,
 * and wrong Uzbek apostrophes. A key counts as used when `source` holds it in quotes.
 */
export function findProblems(catalogs, source) {
  const keys = new Set(Object.values(catalogs).flatMap(Object.keys));
  const problems = [];
  for (const key of keys) {
    for (const [locale, messages] of Object.entries(catalogs)) {
      const text = messages[key];
      if (text === undefined) problems.push(`${locale}: missing "${key}"`);
      else if (typeof text !== 'string' || text.trim() === '')
        problems.push(`${locale}: empty "${key}"`);
      // oʻ and gʻ need U+02BB, not a keyboard apostrophe or a quotation mark.
      else if (locale === 'uz' && /[og]['`´‘’ʼ]/i.test(text))
        problems.push(`uz: use ʻ (U+02BB) in oʻ and gʻ: "${key}"`);
    }
    const texts = Object.values(catalogs)
      .map((messages) => messages[key])
      .filter((text) => typeof text === 'string');
    if (new Set(texts.map(placeholders)).size > 1)
      problems.push(`all: different placeholders in "${key}"`);
    if (!["'", '"'].some((quote) => source.includes(quote + key + quote)))
      problems.push(`all: unused "${key}"`);
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = (locale) =>
    JSON.parse(readFileSync(new URL(`./${locale}.json`, import.meta.url), 'utf8'));
  const cwd = fileURLToPath(new URL('../../apps', import.meta.url));
  const source = globSync('*/src/**/*.{ts,tsx}', { cwd })
    .filter((file) => !file.includes('.test.'))
    .map((file) => readFileSync(`${cwd}/${file}`, 'utf8'))
    .join('\n');
  const problems = findProblems(Object.fromEntries(LOCALES.map((l) => [l, read(l)])), source);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
  console.log('i18n: ok');
}
