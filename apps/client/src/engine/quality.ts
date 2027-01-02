export const QUALITIES = ['low', 'medium', 'high'] as const;
export type Quality = (typeof QUALITIES)[number];

interface Graphics {
  /** Which distances of the map apply. */
  lod: 'phone' | 'pc';
  /** Shadows, and cars with all their triangles. */
  fine: boolean;
  /** Street lamps that light the things around them. The others only look lit. */
  lamps: number;
  /** Drops of rain or flakes of snow around the camera. */
  drops: number;
  /** Most pixels drawn for one CSS pixel along each side. More costs a lot and is hard to see. */
  pixels: number;
}

export const GRAPHICS: Record<Quality, Graphics> = {
  low: { lod: 'phone', fine: false, lamps: 0, drops: 1200, pixels: 0.8 },
  medium: { lod: 'phone', fine: false, lamps: 3, drops: 2500, pixels: 2 },
  high: { lod: 'pc', fine: true, lamps: 8, drops: 8000, pixels: 2 },
};

function isPhone(): boolean {
  return matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
}

/** The saved choice, or what suits this device. */
export function initialQuality(saved: string | null): Quality {
  return QUALITIES.find((quality) => quality === saved) ?? (isPhone() ? 'medium' : 'high');
}
