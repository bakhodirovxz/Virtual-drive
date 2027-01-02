import { Ajv2020 } from 'ajv/dist/2020.js';
import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const files = (folder) => readdirSync(new URL(folder, import.meta.url)).map((n) => `${folder}${n}`);

const check = (schema) => {
  const validate = new Ajv2020({ allErrors: true }).compile(read(schema));
  return (json) => (validate(json) ? [] : validate.errors);
};

test('the surfaces match their schema', () => {
  expect(check('./schema/surfaces.schema.json')(read('./surfaces.json'))).toEqual([]);
});

test('the driving feel matches its schema', () => {
  expect(check('./schema/driving.schema.json')(read('./driving.json'))).toEqual([]);
});

test('the sounds match their schema, and every surface has a step', () => {
  expect(check('./schema/sounds.schema.json')(read('./sounds.json'))).toEqual([]);
  const names = (json) => Object.keys(json).sort();
  expect(names(read('./sounds.json').steps)).toEqual(names(read('./surfaces.json').surfaces));
});

test('the walker matches its schema', () => {
  expect(check('./schema/walking.schema.json')(read('./walking.json'))).toEqual([]);
  expect(check('./schema/walker.schema.json')(read('./walker.json'))).toEqual([]);
});

test('the streets match their schema', () => {
  expect(check('./schema/streets.schema.json')(read('./streets.json'))).toEqual([]);
});

test('the places match their schema', () => {
  expect(check('./schema/places.schema.json')(read('./places.json'))).toEqual([]);
});

test('the rhythm of the town matches its schema', () => {
  const life = read('./life.json');
  expect(check('./schema/life.schema.json')(life)).toEqual([]);
  for (const [least, most] of [life.power_cuts.every_minutes, life.power_cuts.last_minutes])
    expect(least).toBeLessThanOrEqual(most);
});

const cars = files('./cars/');
const problems = check('./schema/car.schema.json');

test('there are cars', () => expect(cars.length).toBeGreaterThanOrEqual(3));

test.each(cars)('%s matches its schema', (path) => {
  const car = read(path);
  expect(problems(car)).toEqual([]);
  // What a schema cannot say: some numbers must rise, others must fall.
  const falling = [...car.gearbox.gears].sort((a, b) => b - a);
  expect(car.gearbox.gears).toEqual(falling);
  const rpms = car.engine.torque.map(([rpm]) => rpm);
  expect(rpms).toEqual([...new Set(rpms)].sort((a, b) => a - b));
  for (const [low, high] of Object.values(car.expected)) expect(low).toBeLessThan(high);
});

test('a wrong car is refused', () => {
  const car = read(cars[0]);
  expect(problems({ ...car, body: { ...car.body, mass: '960' } })).not.toEqual([]);
  expect(problems({ ...car, colour: 'red' })).not.toEqual([]);
});
