import { expect, it } from 'vitest';
import { readOutlines, readRoads } from './plan-files';

it('reads roads', () => {
  const file = new DataView(new ArrayBuffer(32 + 2 * 16 + 40 + 2 * 12 + 16 + 5));
  [...'TRG1'].forEach((c, i) => file.setUint8(i, c.charCodeAt(0)));
  [2, 1, 2, 1, 4].forEach((count, i) => file.setUint32(4 + i * 4, count, true));
  const edge = 32 + 2 * 16;
  file.setUint32(edge + 20, 2, true); // points
  file.setUint32(edge + 24, 1, true); // the name, after one turn and the empty name
  new Uint8Array(file.buffer).set(new TextEncoder().encode('\0oʻ\0'), edge + 40 + 24 + 16);
  file.setUint8(edge + 32, 2);
  file.setUint8(edge + 36, 70);
  file.setUint8(edge + 35, 1); // against the line only
  file.setUint16(edge + 38, 1250, true);
  [10, 1, -20, 30, 2, -40].forEach((v, i) => file.setFloat32(edge + 40 + i * 4, v, true));
  const [road, ...rest] = readRoads(file.buffer);
  expect(rest).toEqual([]);
  expect(road).toMatchObject({ roadClass: 2, width: 12.5, oneWay: -1, name: 'oʻ', signed: 70 });
  expect([...(road?.line ?? [])]).toEqual([10, -20, 30, -40]);

  file.setUint8(edge + 37, 32);
  expect(readRoads(file.buffer)[0]?.signed).toBeNull();
});

it('reads outlines one after another', () => {
  const file = new DataView(new ArrayBuffer(12 + 2 * 8 + 6 * 4));
  [...'TOL1'].forEach((c, i) => file.setUint8(i, c.charCodeAt(0)));
  file.setUint32(4, 2, true);
  file.setUint32(8, 6, true);
  for (const building of [0, 1]) {
    file.setUint16(12 + building * 8, 3, true);
    file.setUint8(14 + building * 8, building * 4);
    file.setInt16(16 + building * 8, 1200, true);
    file.setInt16(18 + building * 8, 1550, true);
  }
  for (let i = 0; i < 12; i++) file.setInt16(28 + i * 2, i * 8, true);
  expect(
    readOutlines(file.buffer).map(({ ring, ...rest }) => ({ ...rest, ring: [...ring] })),
  ).toEqual([
    { rule: 0, low: 12, high: 15.5, ring: [0, 1, 2, 3, 4, 5] },
    { rule: 4, low: 12, high: 15.5, ring: [6, 7, 8, 9, 10, 11] },
  ]);
});

it('refuses other files', () => {
  expect(() => readRoads(new ArrayBuffer(64))).toThrow('TRG1');
});
