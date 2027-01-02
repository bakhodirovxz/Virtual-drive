import type { Locale, Translate } from '@tosh/i18n';
import { useEffect, useState, type MouseEvent } from 'react';
import type { DriveState } from '../engine/car/player-car';
import type { Engine } from '../engine/engine';
import { Icon } from './icons';

const REFRESH_MS = 100;
const KMH = 3.6;
const VIEW_NAMES = { chase: 'view.chase', bonnet: 'view.bonnet', free: 'view.free' } as const;
const REFUSALS = { moving: 'door.moving', room: 'door.room' } as const;
const TURN_NAMES = { left: 'signal.left', right: 'signal.right' } as const;
export const CAR_LABELS = {
  chaqmoq: 'car.chaqmoq',
  karvon: 'car.karvon',
  zumrad: 'car.zumrad',
} as const;

/** From here on the fuel gauge warns. */
const LOW_FUEL = 0.15;

interface Props {
  engine: Engine;
  locale: Locale;
  t: Translate;
}

function read(engine: Engine) {
  const { view, drive, signals, walk, refusal } = engine.driving();
  return {
    view,
    drive,
    walk,
    refusal,
    lights: signals?.lights ?? false,
    hazard: signals?.hazard ?? false,
    turn: signals?.turn ?? null,
    lit: { left: signals?.lit('left') ?? false, right: signals?.lit('right') ?? false },
  };
}

/** The street, the speed and the fuel, and the buttons for the car and the camera. */
export function DrivePanel({ engine, locale, t }: Props) {
  const [shown, setShown] = useState(() => read(engine));
  const { view, drive, walk, refusal, lights, hazard, turn, lit } = shown;
  useEffect(() => {
    const timer = setInterval(() => setShown(read(engine)), REFRESH_MS);
    return () => {
      clearInterval(timer);
      engine.holdHorn(false);
    };
  }, [engine]);

  /** A button that keeps the focus after a click would take the space bar from the driver. */
  const press = (act: () => void) => (event: MouseEvent<HTMLButtonElement>) => {
    act();
    setShown(read(engine));
    if (event.detail > 0) event.currentTarget.blur();
  };
  const turning = (side: 'left' | 'right') => (
    <button
      type="button"
      className={lit[side] ? 'lit' : undefined}
      aria-label={t(TURN_NAMES[side])}
      title={t(TURN_NAMES[side])}
      aria-pressed={turn === side}
      onClick={press(() => engine.signal(side))}
      data-testid={`signal-${side}`}
    >
      <Icon name={side} />
    </button>
  );
  const help = view === 'free' ? 'help.free' : walk ? 'help.walk' : 'help.drive';
  const quiet = () => engine.holdHorn(false);
  return (
    <div className="drive">
      <p className="panel help">{t(help)}</p>
      {view !== 'free' && refusal && (
        <p className="panel refusal" role="status">
          {t(REFUSALS[refusal])}
        </p>
      )}
      {view !== 'free' && !walk && (
        <div className="signals">
          <button
            type="button"
            aria-label={t('signal.lights')}
            title={t('signal.lights')}
            aria-pressed={lights}
            onClick={press(() => engine.signal('lights'))}
            data-testid="lights"
          >
            <Icon name="lights" />
          </button>
          {turning('left')}
          <button
            type="button"
            className={hazard && lit.left ? 'lit' : undefined}
            aria-label={t('signal.hazard')}
            title={t('signal.hazard')}
            aria-pressed={hazard}
            onClick={press(() => engine.signal('hazard'))}
            data-testid="hazard"
          >
            <Icon name="hazard" />
          </button>
          {turning('right')}
          <button
            type="button"
            aria-label={t('signal.horn')}
            title={t('signal.horn')}
            onPointerDown={() => engine.holdHorn(true)}
            onPointerUp={quiet}
            onPointerLeave={quiet}
            onPointerCancel={quiet}
            onContextMenu={(event) => event.preventDefault()}
            onKeyDown={({ code }) => {
              if (code === 'Enter' || code === 'Space') engine.holdHorn(true);
            }}
            onKeyUp={quiet}
            onBlur={quiet}
            onClick={press(quiet)}
            data-testid="horn"
          >
            <Icon name="horn" />
          </button>
        </div>
      )}
      <div className="signals">
        <button
          type="button"
          aria-label={t(walk && view !== 'free' ? 'view.walk' : VIEW_NAMES[view])}
          title={t(walk && view !== 'free' ? 'view.walk' : VIEW_NAMES[view])}
          onClick={press(() => engine.nextView())}
          data-testid="view"
        >
          <Icon name="camera" />
        </button>
      </div>
      {view !== 'free' && (!walk || walk.nearCar) && (
        <button
          type="button"
          className="door"
          onClick={press(() => engine.useDoor())}
          data-testid="door"
        >
          <Icon name="door" />
          {t(walk ? 'walk.enter' : 'walk.leave')}
        </button>
      )}
      {view !== 'free' && (
        <button type="button" onClick={press(() => engine.resetCar())} data-testid="reset">
          {t(walk ? 'car.call' : 'car.reset')}
        </button>
      )}
      {drive && !walk && view !== 'free' && <Dashboard drive={drive} locale={locale} t={t} />}
    </div>
  );
}

function Dashboard({ drive, locale, t }: { drive: DriveState; locale: Locale; t: Translate }) {
  const { street, fuel } = drive;
  const speed = Math.round(Math.abs(drive.speed) * KMH);
  const gear = drive.gear < 0 ? t('drive.reverse') : drive.gear.toLocaleString(locale);
  const unnamed = street?.yard ? 'street.yard' : 'street.unnamed';
  const name = street ? (street.name ?? t(unnamed)) : t('street.none');
  const percent = Math.round(fuel * 100);
  return (
    <div
      className="panel dashboard"
      data-testid="dashboard"
      data-car={drive.car}
      data-colour={drive.colour}
    >
      <p className="street" title={name} data-testid="street">
        {name}
      </p>
      <div className="speed">
        {street && (
          <span className="limit" role="img" aria-label={`${t('drive.limit')}: ${street.limit}`}>
            {street.limit.toLocaleString(locale)}
          </span>
        )}
        <p className={street && speed > street.limit ? 'too-fast' : undefined}>
          <strong title={t('drive.speed')} data-testid="speed">
            {speed.toLocaleString(locale)}
          </strong>{' '}
          {t('unit.kmh')}
        </p>
        <abbr title={t('drive.gear')}>{gear}</abbr>
      </div>
      <meter
        aria-label={t('drive.rpm')}
        max={drive.limit}
        high={drive.limit * 0.9}
        value={drive.rpm}
      />
      <div className={fuel < LOW_FUEL ? 'fuel low' : 'fuel'} title={t('drive.fuel')}>
        <Icon name="fuel" />
        {fuel > 0 ? (
          <div
            className="gauge"
            role="meter"
            aria-label={t('drive.fuel')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            data-testid="fuel"
          >
            <i style={{ width: `${percent}%` }} />
          </div>
        ) : (
          <span role="status">{t('drive.empty')}</span>
        )}
      </div>
    </div>
  );
}
