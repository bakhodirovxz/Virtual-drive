import type { Outline, Road } from '../engine/map/plan-files';

/** Metres for one pixel of the prepared picture. */
const METRES = 2;
const LAND = '#e9e4d6';
const HOUSE = '#c3b8a4';
const ROAD_EDGE = '#a99f8c';
/** From the widest roads to the smallest, by road class. */
const ROAD_FILL = ['#f0a848', '#f0a848', '#f6c667', '#fbe08b', '#fff3c4'];
const SMALL_ROAD = '#ffffff';

export interface MapPicture {
  image: HTMLCanvasElement;
  west: number;
  /** Smallest z: the northern border. */
  north: number;
  metres: number;
}

interface Bounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** Draws the whole map once. Moving it about afterwards is cheap. */
export function drawMap(bounds: Bounds, roads: readonly Road[], outlines: readonly Outline[]) {
  const image = document.createElement('canvas');
  image.width = (bounds.east - bounds.west) / METRES;
  image.height = (bounds.north - bounds.south) / METRES;
  const pen = image.getContext('2d');
  if (!pen) throw new Error('No canvas for the map');
  pen.fillStyle = LAND;
  pen.fillRect(0, 0, image.width, image.height);
  pen.setTransform(1 / METRES, 0, 0, 1 / METRES, -bounds.west / METRES, bounds.north / METRES);

  const trace = (points: Float32Array) => {
    for (let i = 0; i < points.length; i += 2) {
      const [x = 0, z = 0] = [points[i], points[i + 1]];
      if (i === 0) pen.moveTo(x, z);
      else pen.lineTo(x, z);
    }
  };
  pen.fillStyle = HOUSE;
  pen.beginPath();
  for (const { ring } of outlines) {
    trace(ring);
    pen.closePath();
  }
  pen.fill();

  pen.lineCap = pen.lineJoin = 'round';
  // Small roads first, so that the main ones run on top of them.
  const sorted = roads.toSorted((a, b) => b.roadClass - a.roadClass);
  for (const edge of [true, false])
    for (const { line, width, roadClass } of sorted) {
      pen.beginPath();
      trace(line);
      // A little wider than real, or small streets would vanish at this size.
      pen.lineWidth = Math.max(width, 7) + (edge ? 5 : 0);
      pen.strokeStyle = edge ? ROAD_EDGE : (ROAD_FILL[roadClass] ?? SMALL_ROAD);
      pen.stroke();
    }
  return { image, west: bounds.west, north: -bounds.north, metres: METRES } satisfies MapPicture;
}

export interface MapView {
  /** What lies in the middle, in game axes. */
  x: number;
  z: number;
  /** Metres for one pixel of the canvas. */
  scale: number;
}

/** Draws the part around a place, and an arrow where the camera stands. North is up. */
export function showMap(
  canvas: HTMLCanvasElement,
  { image, west, north, metres }: MapPicture,
  view: MapView,
  camera: { x: number; z: number; yaw: number },
): void {
  const pen = canvas.getContext('2d');
  if (!pen) return;
  const ratio = Math.min(devicePixelRatio, 2);
  const [width, height] = [canvas.clientWidth * ratio, canvas.clientHeight * ratio];
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const zoom = ratio / view.scale;
  const toCanvas = (x: number, z: number) =>
    [width / 2 + (x - view.x) * zoom, height / 2 + (z - view.z) * zoom] as const;
  pen.fillStyle = LAND;
  pen.fillRect(0, 0, width, height);
  const [left, top] = toCanvas(west, north);
  const size = metres * zoom;
  pen.drawImage(image, left, top, image.width * size, image.height * size);

  const [x, y] = toCanvas(camera.x, camera.z);
  pen.save();
  pen.translate(x, y);
  pen.rotate(-camera.yaw);
  pen.scale(ratio, ratio);
  pen.beginPath();
  pen.moveTo(0, -11);
  pen.lineTo(8, 9);
  pen.lineTo(0, 4);
  pen.lineTo(-8, 9);
  pen.closePath();
  pen.fillStyle = '#d8352a';
  pen.strokeStyle = '#ffffff';
  pen.lineWidth = 2;
  pen.fill();
  pen.stroke();
  pen.restore();
}
