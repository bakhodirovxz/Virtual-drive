import type { Translate } from '@tosh/i18n';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Engine } from '../engine/engine';
import { Credits } from './Credits';
import { drawMap, showMap, type MapPicture, type MapView } from './map-drawing';

const SMALL_SCALE = 2.5; // metres a pixel
const SMALL_REFRESH_MS = 100;
const SCALES = { closest: 0.5, widest: 16 };

interface Props {
  engine: Engine;
  t: Translate;
}

/** The small map in the corner, and the large one that opens from it. */
export function TownMap({ engine, t }: Props) {
  const [picture, setPicture] = useState<MapPicture | null>(null);
  const [large, setLarge] = useState(false);
  const small = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let closed = false;
    engine.plan().then(
      (plan) => {
        if (plan && !closed) setPicture(drawMap(plan.manifest.bounds, plan.roads, plan.outlines));
      },
      (error: unknown) => console.error(error),
    );
    return () => {
      closed = true;
    };
  }, [engine]);

  useEffect(() => {
    if (!picture || large) return;
    const draw = () => {
      const view = engine.view();
      if (small.current) showMap(small.current, picture, { ...view, scale: SMALL_SCALE }, view);
    };
    draw();
    const timer = setInterval(draw, SMALL_REFRESH_MS);
    return () => clearInterval(timer);
  }, [engine, picture, large]);

  if (!picture) return null;
  return (
    <>
      <div className="minimap">
        <button type="button" onClick={() => setLarge(true)} aria-label={t('map.open')}>
          <canvas ref={small} />
        </button>
        <Credits t={t} />
      </div>
      {large && (
        <LargeMap engine={engine} t={t} picture={picture} onClose={() => setLarge(false)} />
      )}
    </>
  );
}

interface LargeProps extends Props {
  picture: MapPicture;
  onClose: () => void;
}

function LargeMap({ engine, t, picture, onClose }: LargeProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<MapView>(() => ({ ...engine.view(), scale: 4 }));
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  useEffect(() => dialog.current?.showModal(), []);
  useEffect(() => {
    const draw = () => canvas.current && showMap(canvas.current, picture, view, engine.view());
    draw();
    addEventListener('resize', draw);
    return () => removeEventListener('resize', draw);
  }, [engine, picture, view]);

  const zoom = (factor: number) =>
    setView((old) => ({
      ...old,
      scale: Math.min(SCALES.widest, Math.max(SCALES.closest, old.scale * factor)),
    }));

  const down = (event: PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, moved: false };
  };
  const move = (event: PointerEvent) => {
    const from = drag.current;
    if (!from) return;
    const [dx, dy] = [event.clientX - from.x, event.clientY - from.y];
    if (!from.moved && Math.hypot(dx, dy) < 6) return;
    drag.current = { x: event.clientX, y: event.clientY, moved: true };
    setView((old) => ({ ...old, x: old.x - dx * old.scale, z: old.z - dy * old.scale }));
  };
  const up = (event: PointerEvent<HTMLCanvasElement>) => {
    const from = drag.current;
    drag.current = null;
    if (!from || from.moved) return;
    const box = event.currentTarget.getBoundingClientRect();
    engine.moveTo(
      view.x + (event.clientX - box.left - box.width / 2) * view.scale,
      view.z + (event.clientY - box.top - box.height / 2) * view.scale,
    );
    onClose();
  };

  return (
    <dialog
      ref={dialog}
      className="large-map"
      // React also reports the closing of the sources, which open on top of the map.
      onClose={(event) => event.target === event.currentTarget && onClose()}
      aria-label={t('map.title')}
    >
      <canvas
        ref={canvas}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => (drag.current = null)}
        onWheel={({ deltaY }) => zoom(deltaY > 0 ? 1.25 : 0.8)}
      />
      <div className="map-tools">
        <p className="panel">{t('map.help')}</p>
        <button type="button" onClick={() => zoom(0.67)} aria-label={t('map.closer')}>
          {'+'}
        </button>
        <button type="button" onClick={() => zoom(1.5)} aria-label={t('map.wider')}>
          {'−'}
        </button>
        <button type="button" onClick={onClose}>
          {t('action.close')}
        </button>
      </div>
      <Credits t={t} />
    </dialog>
  );
}
