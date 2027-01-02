import type { Translate } from '@tosh/i18n';
import { useEffect, useState } from 'react';
import type { Engine } from '../engine/engine';

const REFRESH_MS = 500;

/** The clock of the town. Nobody needs every minute of it, so it shows every fifth. */
function read(engine: Engine): string {
  const minutes = Math.floor((engine.hour * 60) / 5) * 5;
  const two = (value: number) => String(value).padStart(2, '0');
  return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

export function Clock({ engine, t }: { engine: Engine; t: Translate }) {
  const [shown, setShown] = useState(() => read(engine));
  useEffect(() => {
    const timer = setInterval(() => setShown(read(engine)), REFRESH_MS);
    return () => clearInterval(timer);
  }, [engine]);
  return (
    <time className="panel clock" title={t('menu.time')} data-testid="clock">
      {shown}
    </time>
  );
}
