import places from '@tosh/content/places.json';
import type { MessageKey, Translate } from '@tosh/i18n';
import { useLayoutEffect, useRef, useState } from 'react';
import { CAR_NAMES, carFile } from '../engine/car/cars';
import { TIME_CHOICES, type TimeChoice } from '../engine/daytime';
import type { Engine } from '../engine/engine';
import { QUALITIES, type Quality } from '../engine/quality';
import { SEASONS, type Season } from '../engine/season';
import { WEATHER_CHOICES, type WeatherChoice } from '../engine/weather';
import { VOLUMES, type Volume } from '../engine/sound/sounds';
import { Credits } from './Credits';
import { CAR_LABELS } from './DrivePanel';

/** The maps that have a list of places, and a name for every place. */
const PLACES: Record<string, Partial<Record<Place, number[]>>> = { yangiyol: places.yangiyol };
type Place = keyof typeof places.yangiyol;
const PLACE_NAMES = {
  centre: 'place.centre',
  station: 'place.station',
  park: 'place.park',
  mosque: 'place.mosque',
  bazaar: 'place.bazaar',
  culture: 'place.culture',
  college: 'place.college',
  katak: 'place.katak',
  waterpark: 'place.waterpark',
} as const satisfies Record<Place, MessageKey>;
const QUALITY_NAMES = {
  low: 'graphics.low',
  medium: 'graphics.medium',
  high: 'graphics.high',
} as const satisfies Record<Quality, MessageKey>;

const VOLUME_NAMES = {
  off: 'sound.off',
  quiet: 'sound.quiet',
  normal: 'sound.normal',
} as const satisfies Record<Volume, MessageKey>;

const TIME_NAMES = {
  running: 'time.running',
  day: 'time.day',
  dusk: 'time.dusk',
  night: 'time.night',
} as const satisfies Record<TimeChoice, MessageKey>;

const SEASON_NAMES = {
  spring: 'season.spring',
  summer: 'season.summer',
  autumn: 'season.autumn',
  winter: 'season.winter',
} as const satisfies Record<Season, MessageKey>;

const WEATHER_NAMES = {
  changing: 'weather.changing',
  clear: 'weather.clear',
  cloudy: 'weather.cloudy',
  fog: 'weather.fog',
  dust: 'weather.dust',
  rain: 'weather.rain',
  snow: 'weather.snow',
} as const satisfies Record<WeatherChoice, MessageKey>;

interface Props {
  engine: Engine;
  /** The player has been on the road before. */
  known: boolean;
  quality: Quality;
  onQuality: (quality: Quality) => void;
  time: TimeChoice;
  onTime: (time: TimeChoice) => void;
  season: Season;
  onSeason: (season: Season) => void;
  weather: WeatherChoice;
  onWeather: (weather: WeatherChoice) => void;
  volume: Volume;
  onVolume: (volume: Volume) => void;
  onPlay: () => void;
  t: Translate;
}

/** Stands beside the car: garage, place, graphics, and the button that starts the drive. */
export function Menu(props: Props) {
  const { engine, known, quality, onQuality, time, onTime, weather, onWeather, onPlay, t } = props;
  const { season, onSeason, volume, onVolume } = props;
  const box = useRef<HTMLElement>(null);
  const [garage, setGarage] = useState(() => engine.garage());
  const [here] = useState(() => engine.view());

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    // The car stands beside the menu, or above it on an upright screen.
    const fit = () => {
      const { right, top } = element.getBoundingClientRect();
      const upright = innerWidth < innerHeight;
      engine.setMenu({
        left: upright ? 0 : right / innerWidth,
        below: upright ? 1 - top / innerHeight : 0,
      });
    };
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    observer.observe(document.body);
    return () => {
      observer.disconnect();
      engine.setMenu(null);
    };
  }, [engine]);

  if (!garage) return null;
  const change = (act: () => void) => () => {
    act();
    setGarage(engine.garage());
  };
  const list = PLACES[engine.area ?? ''] ?? {};
  const names = Object.keys(list) as Place[];
  return (
    <main ref={box} className="panel menu">
      <h1>{t('app.title')}</h1>
      <div role="group" aria-label={t('menu.garage')}>
        <div className="cars">
          {CAR_NAMES.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={name === garage.car}
              onClick={change(() => engine.chooseCar(name))}
            >
              {t(CAR_LABELS[name])}
            </button>
          ))}
        </div>
        <div className="colours">
          {carFile(garage.car).look.colours.map((colour, index) => (
            <button
              key={colour}
              type="button"
              aria-label={t('menu.colour', { n: String(index + 1) })}
              aria-pressed={index === garage.paint}
              onClick={change(() => engine.paintCar(index))}
            >
              <i style={{ background: colour }} />
            </button>
          ))}
        </div>
      </div>
      <div className="choices">
        {names.length > 0 && (
          <label>
            {t('menu.place')}
            <select
              defaultValue=""
              onChange={({ target }) => {
                const [east, north] = list[target.value as Place] ?? [here.x, -here.z];
                engine.moveTo(east ?? 0, -(north ?? 0));
              }}
            >
              <option value="">{t('place.here')}</option>
              {names.map((name) => (
                <option key={name} value={name}>
                  {t(PLACE_NAMES[name])}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {t('menu.time')}
          <select
            value={time}
            onChange={({ target }) => {
              const chosen = TIME_CHOICES.find((name) => name === target.value);
              if (chosen) onTime(chosen);
            }}
          >
            {TIME_CHOICES.map((name) => (
              <option key={name} value={name}>
                {t(TIME_NAMES[name])}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('menu.season')}
          <select
            value={season}
            onChange={({ target }) => {
              const chosen = SEASONS.find((name) => name === target.value);
              if (chosen) onSeason(chosen);
            }}
          >
            {SEASONS.map((name) => (
              <option key={name} value={name}>
                {t(SEASON_NAMES[name])}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('menu.weather')}
          <select
            value={weather}
            onChange={({ target }) => {
              const chosen = WEATHER_CHOICES.find((name) => name === target.value);
              if (chosen) onWeather(chosen);
            }}
          >
            {WEATHER_CHOICES.map((name) => (
              <option key={name} value={name}>
                {t(WEATHER_NAMES[name])}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('menu.graphics')}
          <select
            value={quality}
            data-testid="graphics"
            onChange={({ target }) => {
              const chosen = QUALITIES.find((name) => name === target.value);
              if (chosen) onQuality(chosen);
            }}
          >
            {QUALITIES.map((name) => (
              <option key={name} value={name}>
                {t(QUALITY_NAMES[name])}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('menu.sound')}
          <select
            value={volume}
            data-testid="volume"
            onChange={({ target }) => {
              const chosen = VOLUMES.find((name) => name === target.value);
              if (chosen) onVolume(chosen);
            }}
          >
            {VOLUMES.map((name) => (
              <option key={name} value={name}>
                {t(VOLUME_NAMES[name])}
              </option>
            ))}
          </select>
        </label>
      </div>
      <button type="button" className="go" data-testid="play" onClick={onPlay} autoFocus>
        {t(known ? 'menu.continue' : 'menu.start')}
      </button>
      <Credits t={t} />
    </main>
  );
}
