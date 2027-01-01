import { detectLocale, translate } from '@tosh/i18n';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

const locale = detectLocale(navigator.languages);
document.documentElement.lang = locale;
document.title = translate(locale, 'app.title');

const root = document.getElementById('root');
if (!root) throw new Error('#root is missing from index.html');

createRoot(root).render(
  <StrictMode>
    <main>
      <h1>{translate(locale, 'app.title')}</h1>
      <p>{translate(locale, 'app.status')}</p>
    </main>
  </StrictMode>,
);
