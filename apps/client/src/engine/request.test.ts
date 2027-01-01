import { expect, it } from 'vitest';
import { readRequest } from './request';

it('shows the town when nothing is asked', () => {
  expect(readRequest('')).toEqual({
    scene: 'town',
    measureSeconds: 0,
    tour: null,
    at: null,
    resolution: 1,
  });
});

it('reads the bench scene and limits the time', () => {
  expect(readRequest('?scene=bench&measure=10')).toMatchObject({
    scene: 'bench',
    measureSeconds: 10,
  });
  expect(readRequest('?measure=99999').measureSeconds).toBe(600);
  for (const bad of ['-5', 'x', '']) expect(readRequest(`?measure=${bad}`).measureSeconds).toBe(0);
});

it('reads a place, and ignores a broken one', () => {
  expect(readRequest('?at=-200,770').at).toEqual([-200, 770, 5, 0, 0]);
  expect(readRequest('?at=1,2,3,90,-10').at).toEqual([1, 2, 3, 90, -10]);
  expect(readRequest('?at=1').at).toBeNull();
  expect(readRequest('?at=a,b').at).toBeNull();
});

it('knows the two tours', () => {
  expect(readRequest('?tour=map').tour).toBe('map');
  expect(readRequest('?tour=x').tour).toBeNull();
});

it('draws fewer pixels only when asked, and never none', () => {
  expect(readRequest('?resolution=0.25').resolution).toBe(0.25);
  expect(readRequest('?resolution=0.001').resolution).toBe(0.1);
  for (const bad of ['5', '0', '-1', 'x', ''])
    expect(readRequest(`?resolution=${bad}`).resolution).toBe(1);
});
