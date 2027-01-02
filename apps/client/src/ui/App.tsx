import { LOCALES, isLocale, translator, type MessageKey } from '@tosh/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { backendAfterLoss, requestedBackend } from '../engine/backend';
import { TIME_CHOICES } from '../engine/daytime';
import { Engine, type Stats } from '../engine/engine';
import { initialQuality } from '../engine/quality';
import { readRequest, wantsMenu } from '../engine/request';
import { readGame } from '../engine/saved-game';
import { WEATHER_CHOICES } from '../engine/weather';
import { SEASONS, seasonOn } from '../engine/season';
import { VOLUMES } from '../engine/sound/sounds';
import { load, store } from '../storage';
import { Clock } from './Clock';
import { DrivePanel } from './DrivePanel';
import { HeightLegend } from './HeightLegend';
import { Menu } from './Menu';
import { StatsPanel } from './StatsPanel';
import { TownMap } from './TownMap';
import { initialLocale, saveLocale } from './locale';

const GAME_KEY = 'game';
const GRAPHICS_KEY = 'graphics';
const TIME_KEY = 'time';
const WEATHER_KEY = 'weather';
const SEASON_KEY = 'season';
const VOLUME_KEY = 'sound';
/** A browser may end without a word, so the place is kept this often. */
const SAVE_MS = 5000;

const LANGUAGE_NAMES = { uz: 'lang.uz', ru: 'lang.ru', en: 'lang.en' } as const;

export function App() {
  const [locale, setLocale] = useState(initialLocale);
  const [backend, setBackend] = useState(() => requestedBackend(location.search));
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [fellBack, setFellBack] = useState(false);
  const [request] = useState(() => readRequest(location.search));
  const [menu, setMenu] = useState(() => wantsMenu(request));
  const [quality, setQuality] = useState(() => initialQuality(load(GRAPHICS_KEY)));
  const [time, setTime] = useState(
    () =>
      request.time ??
      // A test, a tour and a given place look the same every time.
      (wantsMenu(request)
        ? (TIME_CHOICES.find((name) => name === load(TIME_KEY)) ?? 'running')
        : 'day'),
  );
  const [season, setSeason] = useState(
    () =>
      request.season ??
      (wantsMenu(request)
        ? (SEASONS.find((name) => name === load(SEASON_KEY)) ?? seasonOn(new Date()))
        : 'summer'),
  );
  const [weather, setWeather] = useState(
    () =>
      request.weather ??
      (wantsMenu(request)
        ? (WEATHER_CHOICES.find((name) => name === load(WEATHER_KEY)) ?? 'changing')
        : 'clear'),
  );
  const [volume, setVolume] = useState(
    () => VOLUMES.find((name) => name === load(VOLUME_KEY)) ?? 'normal',
  );
  const [known, setKnown] = useState(() => readGame(load(GAME_KEY)) !== null);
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
    const save = () => {
      const game = running?.save();
      if (game) store(GAME_KEY, JSON.stringify(game));
    };
    const timer = setInterval(save, SAVE_MS);
    addEventListener('pagehide', save);
    Engine.start({
      canvas,
      backend,
      request,
      quality,
      saved: readGame(load(GAME_KEY)),
      onMenu: () => setMenu((open) => !open),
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
      clearInterval(timer);
      removeEventListener('pagehide', save);
      save();
      running?.dispose();
      setEngine(null);
      setStats(null);
      canvas.remove();
    };
  }, [backend, quality, request]);

  useEffect(() => engine?.setTime(time), [engine, time]);
  useEffect(() => engine?.setSeason(season), [engine, season]);
  useEffect(() => engine?.setWeather(weather), [engine, weather]);
  useEffect(() => engine?.setVolume(volume), [engine, volume]);
  useEffect(() => engine?.setHeightView(heights), [engine, heights]);

  const ready = !error && stats !== null && engine !== null;
  const playing = ready && engine.hasMap && !menu;
  return (
    <>
      <div ref={host} className="scene" />
      <div className="ui">
        <div className="top">
          {request.debug && stats && <StatsPanel stats={stats} locale={locale} t={t} />}
          {playing ? (
            <>
              <Clock engine={engine} t={t} />
              <button type="button" className="open-menu" onClick={() => setMenu(true)}>
                {t('menu.open')}
              </button>
            </>
          ) : (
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
          )}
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
        {fellBack && ready && (
          <p className="panel notice" role="status">
            {t('notice.fallback')}
          </p>
        )}
        {ready && engine.hasMap && menu && (
          <Menu
            engine={engine}
            known={known}
            quality={quality}
            time={time}
            onTime={(chosen) => {
              store(TIME_KEY, chosen);
              setTime(chosen);
            }}
            season={season}
            onSeason={(chosen) => {
              store(SEASON_KEY, chosen);
              setSeason(chosen);
            }}
            weather={weather}
            onWeather={(chosen) => {
              store(WEATHER_KEY, chosen);
              setWeather(chosen);
            }}
            onQuality={(chosen) => {
              store(GRAPHICS_KEY, chosen);
              setQuality(chosen);
            }}
            volume={volume}
            onVolume={(chosen) => {
              store(VOLUME_KEY, chosen);
              setVolume(chosen);
            }}
            onPlay={() => {
              setKnown(true);
              setMenu(false);
            }}
            t={t}
          />
        )}
        {ready && !(engine.hasMap && menu) && (
          <div className="bottom">
            {engine.hasMap && <TownMap engine={engine} t={t} />}
            {heights && <HeightLegend t={t} />}
            {engine.hasMap ? (
              <>
                {request.debug && (
                  <button
                    type="button"
                    aria-pressed={heights}
                    onClick={() => setHeights((shown) => !shown)}
                  >
                    {t('heights.title')}
                  </button>
                )}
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
