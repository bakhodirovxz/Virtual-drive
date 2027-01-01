import { LOCALES, isLocale, translator, type MessageKey } from '@tosh/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { backendAfterLoss, requestedBackend } from '../engine/backend';
import { Engine, type Stats } from '../engine/engine';
import { readRequest } from '../engine/request';
import { DrivePanel } from './DrivePanel';
import { HeightLegend } from './HeightLegend';
import { StatsPanel } from './StatsPanel';
import { TownMap } from './TownMap';
import { initialLocale, saveLocale } from './locale';

const LANGUAGE_NAMES = { uz: 'lang.uz', ru: 'lang.ru', en: 'lang.en' } as const;

export function App() {
  const [locale, setLocale] = useState(initialLocale);
  const [backend, setBackend] = useState(() => requestedBackend(location.search));
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [fellBack, setFellBack] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [heights, setHeights] = useState(false);
  const t = useMemo(() => translator(locale), [locale]);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = t('app.title');
  }, [locale, t]);

  useEffect(() => {
    // A canvas keeps its first context type for life, so every start needs a new one.
    const canvas = document.createElement('canvas');
    host.current?.append(canvas);
    let cancelled = false;
    let running: Engine | null = null;
    Engine.start({
      canvas,
      backend,
      request: readRequest(location.search),
      onStats: setStats,
      onLost: (lost) => {
        const next = backendAfterLoss(lost);
        setStats(null);
        if (next) {
          setFellBack(true);
          setBackend(next);
        } else setError('error.lost');
      },
    }).then(
      (started) => {
        if (cancelled) started.dispose();
        else setEngine((running = started));
      },
      (reason: unknown) => {
        console.error(reason);
        if (!cancelled) setError('error.start');
      },
    );
    return () => {
      cancelled = true;
      running?.dispose();
      setEngine(null);
      canvas.remove();
    };
  }, [backend]);

  useEffect(() => engine?.setHeightView(heights), [engine, heights]);

  return (
    <>
      <div ref={host} className="scene" />
      <div className="ui">
        <div className="top">
          {stats && <StatsPanel stats={stats} locale={locale} t={t} />}
          <select
            className="panel"
            aria-label={t('lang.label')}
            value={locale}
            onChange={({ target }) => {
              if (!isLocale(target.value)) return;
              setLocale(target.value);
              saveLocale(target.value);
            }}
          >
            {LOCALES.map((code) => (
              <option key={code} value={code} lang={code}>
                {t(LANGUAGE_NAMES[code])}
              </option>
            ))}
          </select>
        </div>
        {error && (
          <div className="panel message" role="alert">
            <p>{t(error)}</p>
            <button type="button" onClick={() => location.reload()}>
              {t('error.reload')}
            </button>
          </div>
        )}
        {!error && !stats && (
          <p className="panel message" role="status">
            {t('app.loading')}
          </p>
        )}
        {!error && stats && engine && (
          <div className="bottom">
            {engine.hasMap && <TownMap engine={engine} t={t} />}
            {heights && <HeightLegend t={t} />}
            {fellBack && (
              <p className="panel" role="status">
                {t('notice.fallback')}
              </p>
            )}
            {engine.hasMap ? (
              <>
                <button
                  type="button"
                  aria-pressed={heights}
                  onClick={() => setHeights((shown) => !shown)}
                >
                  {t('heights.title')}
                </button>
                <DrivePanel engine={engine} locale={locale} t={t} />
              </>
            ) : (
              <>
                <p className="panel help">{t('help.camera')}</p>
                <button type="button" onClick={() => engine.push()}>
                  {t('boxes.push')}
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </>
  );
}
