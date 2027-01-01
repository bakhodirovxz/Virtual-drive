import type { Locale, Translate } from '@tosh/i18n';
import type { Backend } from '../engine/backend';
import type { Stats } from '../engine/engine';

/** Technical names, the same in every language. */
const BACKEND_NAMES: Record<Backend, string> = { webgpu: 'WebGPU', webgl2: 'WebGL 2' };
const BYTES_PER_MB = 1024 * 1024;

interface Props {
  stats: Stats;
  locale: Locale;
  t: Translate;
}

export function StatsPanel({ stats, locale, t }: Props) {
  const format = (value: number, digits = 0) =>
    value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const rows = [
    [t('stats.fps'), format(stats.fps)],
    [t('stats.frame'), t('unit.ms', { n: format(stats.frameMs, 1) })],
    [t('stats.cpu'), t('unit.ms', { n: format(stats.cpuMs, 1) })],
    [t('stats.drawCalls'), format(stats.drawCalls)],
    [t('stats.triangles'), format(stats.triangles)],
    [t('stats.textures'), t('unit.mb', { n: format(stats.textureBytes / BYTES_PER_MB, 1) })],
    [t('stats.backend'), BACKEND_NAMES[stats.backend]],
  ] as const;
  return (
    <dl className="panel stats" data-testid="stats" data-backend={stats.backend}>
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
