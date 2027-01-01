import chaqmoq from '@tosh/content/cars/chaqmoq.json';
import karvon from '@tosh/content/cars/karvon.json';
import zumrad from '@tosh/content/cars/zumrad.json';

export const CAR_NAMES = ['chaqmoq', 'karvon', 'zumrad'] as const;
export type CarName = (typeof CAR_NAMES)[number];
export type CarFile = typeof chaqmoq;

const cars: Record<CarName, CarFile> = { chaqmoq, karvon, zumrad };
const waiting = new Set<(name: CarName) => void>();

export function carFile(name: CarName): CarFile {
  return cars[name];
}

/** Calls back when somebody saves a car file while `pnpm dev` runs. Returns how to stop. */
export function onCarChange(tell: (name: CarName) => void): () => void {
  waiting.add(tell);
  return () => waiting.delete(tell);
}

if (import.meta.hot) {
  const take = (name: CarName) => (module: Record<string, unknown> | undefined) => {
    if (!module?.default) return;
    cars[name] = module.default as CarFile;
    for (const tell of waiting) tell(name);
  };
  // Vite finds these calls by reading the source, so the paths must stand here as plain text.
  import.meta.hot.accept('@tosh/content/cars/chaqmoq.json', take('chaqmoq'));
  import.meta.hot.accept('@tosh/content/cars/karvon.json', take('karvon'));
  import.meta.hot.accept('@tosh/content/cars/zumrad.json', take('zumrad'));
}
