import type { Locale, Translate } from '@tosh/i18n';
import { useEffect, useState, type MouseEvent } from 'react';
import type { Engine } from '../engine/engine';

const REFRESH_MS = 100;
const KMH = 3.6;
const VIEW_NAMES = { chase: 'view.chase', bonnet: 'view.bonnet', free: 'view.free' } as const;
export const CAR_LABELS = {
  chaqmoq: 'car.chaqmoq',
  karvon: 'car.karvon',
  zumrad: 'car.zumrad',
} as const;

interface Props {
  engine: Engine;
  locale: Locale;
  t: Translate;
}

/** Speed, gear and engine speed, and the buttons for the car and the camera. */
export function DrivePanel({ engine, locale, t }: Props) {
  const [{ view, drive }, setShown] = useState(() => engine.driving());
  useEffect(() => {
    const timer = setInterval(() => setShown(engine.driving()), REFRESH_MS);
    return () => clearInterval(timer);
  }, [engine]);

  /** A button that keeps the focus after a click would take the space bar from the driver. */
  const press = (act: () => void) => (event: MouseEvent<HTMLButtonElement>) => {
    act();
    setShown(engine.driving());
    if (event.detail > 0) event.currentTarget.blur();
  };
  const gear = drive && (drive.gear < 0 ? t('drive.reverse') : drive.gear.toLocaleString(locale));
  return (
    <div className="drive">
      <p className="panel help">{t(view === 'free' ? 'help.free' : 'help.drive')}</p>
      {drive && view !== 'free' && (
        <div
          className="panel dashboard"
          data-testid="dashboard"
          data-car={drive.car}
          data-colour={drive.colour}
        >
          <p>
            <strong title={t('drive.speed')} data-testid="speed">
              {Math.round(Math.abs(drive.speed) * KMH).toLocaleString(locale)}
            </strong>{' '}
            {t('unit.kmh')}
          </p>
          <meter
            aria-label={t('drive.rpm')}
            max={drive.limit}
            high={drive.limit * 0.9}
            value={drive.rpm}
          />
          <p>
            <abbr title={t('drive.gear')}>{gear}</abbr> {t(CAR_LABELS[drive.car])}
          </p>
        </div>
      )}
      <button type="button" onClick={press(() => engine.nextView())} data-testid="view">
        {t(VIEW_NAMES[view])}
      </button>
      {view !== 'free' && (
        <>
          <button type="button" onClick={press(() => engine.resetCar())}>
            {t('car.reset')}
          </button>
          <button type="button" onClick={press(() => engine.nextCar())}>
            {t('car.next')}
          </button>
          <button type="button" onClick={press(() => engine.repaintCar())} data-testid="paint">
            {drive && <i className="paint" style={{ background: drive.colour }} />}
            {t('car.paint')}
          </button>
        </>
      )}
    </div>
  );
}
