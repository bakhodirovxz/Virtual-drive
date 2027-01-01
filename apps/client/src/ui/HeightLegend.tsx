import type { Translate } from '@tosh/i18n';
import { HEIGHT_COLOURS } from '../engine/map/height-view';

const NAMES = {
  osm_height: 'heights.osmHeight',
  osm_levels: 'heights.osmLevels',
  overture_height: 'heights.overtureHeight',
  overture_levels: 'heights.overtureLevels',
  estimate: 'heights.estimate',
} as const;

/** What the colours of the height view mean. */
export function HeightLegend({ t }: { t: Translate }) {
  return (
    <ul className="panel legend" aria-label={t('heights.title')}>
      {Object.entries(NAMES).map(([rule, key]) => (
        <li key={rule}>
          <span style={{ background: HEIGHT_COLOURS[rule] }} />
          {t(key)}
        </li>
      ))}
    </ul>
  );
}
