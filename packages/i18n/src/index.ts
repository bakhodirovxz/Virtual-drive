import en from '../en.json';
import ru from '../ru.json';
import uz from '../uz.json';

export type MessageKey = keyof typeof uz;
export type Locale = 'uz' | 'ru' | 'en';

const messages: Record<Locale, Record<MessageKey, string>> = { uz, ru, en };

/** First supported browser language, or Uzbek when none is supported. */
export function detectLocale(languages: readonly string[]): Locale {
  for (const language of languages) {
    const base = language.toLowerCase().split('-')[0];
    if (base === 'uz' || base === 'ru' || base === 'en') return base;
  }
  return 'uz';
}

export function translate(locale: Locale, key: MessageKey): string {
  return messages[locale][key];
}
