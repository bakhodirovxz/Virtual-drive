//! Pure simulation: no networking, rendering, clock or I/O.
//!
//! The same seed and the same inputs give the same state on every platform. The caller
//! decides when to call [`World::step`]; each call advances time by exactly [`STEP_SECONDS`].

mod car;
mod hash;
mod surface;
mod tile;
mod walker;

use car::Car;
pub use car::{CarError, CarSpec, Controls, FLOATS_PER_CAR};
use hash::StateHasher;
use rand_chacha::ChaCha8Rng;
use rand_chacha::rand_core::{Rng, SeedableRng};
use rapier3d::prelude::*;
use std::collections::{BTreeMap, VecDeque};
pub use surface::{Surface, Weather};
pub use tile::TileError;
use walker::Walker;
pub use walker::{FLOATS_PER_WALKER, Stride, WalkerSpec};

pub const STEPS_PER_SECOND: u32 = 60;
pub const STEP_SECONDS: f32 = 1.0 / STEPS_PER_SECOND as f32;

/// Numbers written per body: position x, y, z, then rotation quaternion x, y, z, w.
pub const FLOATS_PER_BODY: usize = 7;

/// Upper limit for bodies in the placeholder scene, so a caller cannot exhaust memory.
pub const MAX_BODIES: u32 = 10_000;

/// Fastest push, in m/s, that one input can give along each axis.
pub const MAX_PUSH: f32 = 10.0;

const BOX_HALF_SIZE: [f32; 3] = [0.5, 0.4, 0.3];

/// What the player asks for during one step.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Input {
    /// Velocity change in m/s. Each box receives a random share of it.
    pub push: [f32; 3],
}

impl Input {
    /// Inputs come from clients, so they may hold anything, including NaN.
    fn sanitised(self) -> Self {
        Self {
            push: self.push.map(|v| {
                if v.is_finite() {
                    v.clamp(-MAX_PUSH, MAX_PUSH)
                } else {
                    0.0
                }
            }),
        }
    }
}

/// Number of a tile: how many tiles east and north of the origin its south-west corner lies.
pub type TileId = (i32, i32);

/// The solid part of the town. Tiles come and go as the players move.
struct Map {
    tile_size: f32,
    tiles: BTreeMap<TileId, Vec<ColliderHandle>>,
    queue: VecDeque<(TileId, tile::Parts, Vec<Collider>)>,
}

impl Map {
    fn has_ground(&self, at: Vector) -> bool {
        self.tiles.contains_key(&self.tile_at(at.x, at.z))
    }

    fn tile_at(&self, x: f32, z: f32) -> TileId {
        let number = |metres: f32| (metres / self.tile_size).floor() as i32;
        (number(x), number(-z)) // Z points south
    }
}

/// Number of a car in its world. It is not used again after the car has left.
pub type CarId = u32;

/// Number of somebody on foot or in a car. It is not used again after they have left.
pub type WalkerId = u32;

/// People, cars and boxes on an endless floor, or on the tiles of a town.
pub struct World {
    physics: PhysicsWorld,
    map: Option<Map>,
    /// Tiles name their surfaces by their place in this list. The open ground comes last.
    surfaces: Vec<Surface>,
    weather: Weather,
    boxes: Vec<RigidBodyHandle>,
    cars: BTreeMap<CarId, Car>,
    next_car: CarId,
    walkers: BTreeMap<WalkerId, Walker>,
    next_walker: WalkerId,
    rng: ChaCha8Rng,
    tick: u32,
}

impl World {
    /// Creates a flat world with `bodies` boxes, at most [`MAX_BODIES`].
    pub fn new(seed: u32, bodies: u32) -> Self {
        Self::build(seed, bodies, None, vec![Surface::ROAD])
    }

    /// Creates a world whose ground arrives later, tile by tile. `surfaces` follows the
    /// list in the map's manifest, with one more at the end for the open ground.
    pub fn with_map(seed: u32, bodies: u32, tile_size: f32, surfaces: Vec<Surface>) -> Self {
        let map = Map {
            tile_size,
            tiles: BTreeMap::new(),
            queue: VecDeque::new(),
        };
        Self::build(seed, bodies, Some(map), surfaces)
    }

    fn build(seed: u32, bodies: u32, map: Option<Map>, surfaces: Vec<Surface>) -> Self {
        let mut rng = ChaCha8Rng::seed_from_u64(u64::from(seed));
        let mut physics = PhysicsWorld::new();
        physics.integration_parameters.dt = STEP_SECONDS;
        if map.is_none() {
            physics.insert(
                RigidBodyBuilder::fixed(),
                ColliderBuilder::halfspace(rapier3d::na::Unit::new_unchecked(Vector::Y)),
            );
        }

        let [x, y, z] = BOX_HALF_SIZE;
        let boxes = (0..bodies.min(MAX_BODIES))
            .map(|i| {
                let position = Vector::new(
                    unit(&mut rng) * 6.0,
                    2.0 + i as f32 * 0.7,
                    unit(&mut rng) * 6.0,
                );
                let rotation = Vector::new(unit(&mut rng), unit(&mut rng), unit(&mut rng));
                let body = RigidBodyBuilder::dynamic()
                    .translation(position)
                    .rotation(rotation)
                    // The ground of a town is a thin skin. Without this a fast box falls through.
                    .ccd_enabled(map.is_some());
                physics.insert(body, ColliderBuilder::cuboid(x, y, z)).0
            })
            .collect();

        Self {
            physics,
            map,
            surfaces,
            weather: Weather::Dry,
            boxes,
            cars: BTreeMap::new(),
            next_car: 0,
            walkers: BTreeMap::new(),
            next_walker: 0,
            rng,
            tick: 0,
        }
    }

    /// Puts a tile into the world, with its middle at `origin`. An old one with the same
    /// number is replaced. Two worlds stay equal only if they get their tiles in one order.
    pub fn add_tile(&mut self, id: TileId, origin: [f32; 3], file: &[u8]) -> Result<(), TileError> {
        self.queue_tile(id, origin, file)?;
        while self.build_queued() {}
        Ok(())
    }

    /// Like [`World::add_tile`], but the work is left to [`World::build_queued`]. The tile
    /// appears all at once when its last piece is ready.
    pub fn queue_tile(
        &mut self,
        id: TileId,
        origin: [f32; 3],
        file: &[u8],
    ) -> Result<(), TileError> {
        if let Some(map) = &mut self.map {
            let parts = tile::parts(file, Vector::from(origin), &self.surfaces)?;
            map.queue.retain(|(queued, ..)| *queued != id);
            map.queue.push_back((id, parts, Vec::new()));
        }
        Ok(())
    }

    /// Builds one piece of a queued tile. Returns `false` when nothing is queued.
    pub fn build_queued(&mut self) -> bool {
        let Some(map) = &mut self.map else {
            return false;
        };
        let Some((id, parts, made)) = map.queue.front_mut() else {
            return false;
        };
        if parts.build_next(made) {
            return true;
        }
        let (id, made) = (*id, std::mem::take(made));
        self.remove_tile(id);
        let handles = made
            .into_iter()
            .map(|collider| self.physics.insert_collider(collider, None))
            .collect();
        if let Some(map) = &mut self.map {
            map.tiles.insert(id, handles);
        }
        true
    }

    /// Takes a tile out again, also from the queue. Boxes on it wait until it comes back.
    pub fn remove_tile(&mut self, id: TileId) {
        let Some(map) = &mut self.map else { return };
        map.queue.retain(|(queued, ..)| *queued != id);
        for handle in map.tiles.remove(&id).into_iter().flatten() {
            self.physics.remove_collider(handle);
        }
    }

    pub fn has_tile(&self, id: TileId) -> bool {
        self.map
            .as_ref()
            .is_some_and(|map| map.tiles.contains_key(&id))
    }

    pub fn tile_count(&self) -> usize {
        self.map.as_ref().map_or(0, |map| map.tiles.len())
    }

    /// Height of the first solid thing below a point, after at least one step.
    pub fn height_below(&self, at: [f32; 3]) -> Option<f32> {
        self.ground_below(at).map(|(height, _)| height)
    }

    /// The same with the surface, as its place in the list that the world was made with.
    pub fn ground_below(&self, [x, y, z]: [f32; 3]) -> Option<(f32, u8)> {
        // A ray that runs exactly along a grid line of the ground misses it, so a second one
        // goes down a few millimetres beside the first. The higher hit counts.
        let heights = [0.0, 0.004].map(|aside| {
            let ray = Ray::new(Vector::new(x + aside, y, z + aside * 0.7), -Vector::Y);
            let hit = self
                .physics
                .cast_ray(&ray, 1000.0, true, QueryFilter::only_fixed());
            hit.map(|(collider, distance)| {
                let surface = self.physics.colliders[collider].user_data as u8;
                (y - distance, surface)
            })
        });
        let found = heights.into_iter().flatten();
        found.reduce(|a, b| if b.0 > a.0 { b } else { a })
    }

    /// Share of the straight way between two points that is free of solid ground and walls.
    /// Cars do not count. The camera uses it to stay out of walls.
    pub fn clear_way(&self, from: [f32; 3], to: [f32; 3]) -> f32 {
        let (from, to) = (Vector::from(from), Vector::from(to));
        let ray = Ray::new(from, to - from);
        let hit = self
            .physics
            .cast_ray(&ray, 1.0, true, QueryFilter::only_fixed());
        hit.map_or(1.0, |(_, share)| share)
    }

    /// Stacks every box above a point, at rest.
    pub fn place_boxes(&mut self, [x, y, z]: [f32; 3]) {
        if ![x, y, z].iter().all(|v| v.is_finite()) {
            return;
        }
        for (i, &handle) in self.boxes.iter().enumerate() {
            let position = Vector::new(
                x + unit(&mut self.rng) * 4.0 - 2.0,
                y + i as f32 * 0.7,
                z + unit(&mut self.rng) * 4.0 - 2.0,
            );
            let body = &mut self.physics.bodies[handle];
            body.set_translation(position, true);
            body.set_linvel(Vector::ZERO, true);
            body.set_angvel(Vector::ZERO, true);
        }
    }

    /// Puts a car on the ground at `at`, with nobody in it. With `yaw` 0 it looks north, and a
    /// growing `yaw`, in radians, turns it to the left.
    pub fn add_car(&mut self, spec: CarSpec, at: [f32; 3], yaw: f32) -> CarId {
        let id = self.next_car;
        self.next_car += 1;
        let car = Car::new(&mut self.physics, spec, Vector::from(at), yaw);
        self.cars.insert(id, car);
        id
    }

    pub fn remove_car(&mut self, id: CarId) {
        if let Some(car) = self.cars.remove(&id) {
            self.physics.remove_body(car.body);
        }
    }

    /// Changes the numbers of a car while it stands or drives. Used for tuning.
    pub fn set_car_spec(&mut self, id: CarId, spec: CarSpec) {
        if let Some(car) = self.cars.get_mut(&id) {
            car.set_spec(&mut self.physics, spec);
        }
    }

    /// What the driver does from the next step on, until it is called again.
    pub fn set_controls(&mut self, id: CarId, controls: Controls) {
        if let Some(car) = self.cars.get_mut(&id) {
            car.set_controls(controls);
        }
    }

    /// Puts somebody on the ground at `at`. `yaw` is like that of a car.
    pub fn add_walker(&mut self, spec: WalkerSpec, at: [f32; 3], yaw: f32) -> WalkerId {
        let id = self.next_walker;
        self.next_walker += 1;
        self.walkers
            .insert(id, Walker::new(spec, Vector::from(at), yaw));
        id
    }

    pub fn remove_walker(&mut self, id: WalkerId) {
        self.walkers.remove(&id);
    }

    /// Where somebody walks from the next step on, until it is called again.
    pub fn set_stride(&mut self, id: WalkerId, stride: Stride) {
        if let Some(walker) = self.walkers.get_mut(&id) {
            walker.set_stride(stride);
        }
    }

    /// Gets into the car that is within reach. `None` when there is none, or somebody else was
    /// quicker.
    pub fn enter_car(&mut self, id: WalkerId) -> Option<CarId> {
        let taken = self.taken_cars();
        let walker = self.walkers.get_mut(&id)?;
        if walker.near().is_some_and(|car| taken.contains(&car)) {
            return None;
        }
        walker.enter()
    }

    /// Puts somebody into a car without a walk to it, for the start of a game. Returns `false`
    /// when there is no such car, or somebody sits in it.
    pub fn seat(&mut self, id: WalkerId, car: CarId) -> bool {
        let free = self.cars.contains_key(&car) && !self.taken_cars().contains(&car);
        if let Some(walker) = self.walkers.get_mut(&id).filter(|_| free) {
            walker.seat(car);
        }
        free
    }

    /// Gets out beside the car. Returns `false` while it moves, and where there is no room.
    pub fn leave_car(&mut self, id: WalkerId) -> bool {
        let Some(walker) = self.walkers.get_mut(&id) else {
            return false;
        };
        let Some(car) = walker.car.and_then(|car| self.cars.get_mut(&car)) else {
            return false;
        };
        let out = walker.leave(&self.physics, car);
        if out {
            car.set_controls(Controls::PARKED);
        }
        out
    }

    fn taken_cars(&self) -> Vec<CarId> {
        self.walkers.values().filter_map(|w| w.car).collect()
    }

    /// Writes [`FLOATS_PER_WALKER`] numbers per walker into `out`, in the order of their numbers.
    pub fn write_walkers(&self, out: &mut Vec<f32>) {
        out.clear();
        for walker in self.walkers.values() {
            walker.write(out);
        }
    }

    pub fn set_weather(&mut self, weather: Weather) {
        self.weather = weather;
    }

    /// Writes [`FLOATS_PER_CAR`] numbers per car into `out`, in the order of their numbers.
    pub fn write_cars(&self, out: &mut Vec<f32>) {
        out.clear();
        for car in self.cars.values() {
            car.write(&self.physics, out);
        }
    }

    /// What is over a tile that is not here would fall for ever, so it stands still.
    fn hold_without_ground(&mut self) {
        let Some(map) = &self.map else { return };
        let cars = self.cars.values().map(|car| car.body);
        for handle in self.boxes.iter().copied().chain(cars) {
            let body = &mut self.physics.bodies[handle];
            let ready = map.has_ground(body.translation());
            if body.is_enabled() != ready {
                body.set_enabled(ready);
            }
        }
    }

    /// Advances the world by one fixed step.
    pub fn step(&mut self, input: Input) {
        let Input { push } = input.sanitised();
        if push != [0.0; 3] {
            for &handle in &self.boxes {
                let share = Vector::new(
                    push[0] * unit(&mut self.rng),
                    push[1] * unit(&mut self.rng),
                    push[2] * unit(&mut self.rng),
                );
                let body = &mut self.physics.bodies[handle];
                let velocity = body.linvel() + share;
                body.set_linvel(velocity, true);
            }
        }
        self.hold_without_ground();
        for car in self.cars.values_mut() {
            if self.physics.bodies[car.body].is_enabled() {
                car.drive(&mut self.physics, &self.surfaces, self.weather);
            }
        }
        self.physics.step();
        for car in self.cars.values_mut() {
            car.feel_crash(&self.physics);
        }
        let taken = self.taken_cars();
        for walker in self.walkers.values_mut() {
            walker.step(&self.physics, self.map.as_ref(), &self.cars, &taken);
        }
        self.tick = self.tick.wrapping_add(1);
    }

    /// Steps taken since the world was created.
    pub fn tick(&self) -> u32 {
        self.tick
    }

    pub fn body_count(&self) -> usize {
        self.boxes.len()
    }

    /// Writes [`FLOATS_PER_BODY`] numbers per body into `out`, reusing its memory.
    pub fn write_transforms(&self, out: &mut Vec<f32>) {
        out.clear();
        for &handle in &self.boxes {
            let body = &self.physics.bodies[handle];
            let (p, r) = (body.translation(), body.rotation());
            out.extend([p.x, p.y, p.z, r.x, r.y, r.z, r.w]);
        }
    }

    /// Hash of everything that can change: bodies, random numbers and the step counter.
    /// Compares exact bits, so the smallest rounding difference changes it.
    pub fn state_hash(&self) -> u64 {
        let mut hasher = StateHasher::new();
        hasher.write(&self.tick.to_le_bytes());
        hasher.write(&self.rng.get_word_pos().to_le_bytes());
        for &handle in &self.boxes {
            let body = &self.physics.bodies[handle];
            let (p, r) = (body.translation(), body.rotation());
            let (v, w) = (body.linvel(), body.angvel());
            for value in [
                p.x, p.y, p.z, r.x, r.y, r.z, r.w, v.x, v.y, v.z, w.x, w.y, w.z,
            ] {
                hasher.write(&value.to_bits().to_le_bytes());
            }
        }
        for car in self.cars.values() {
            car.hash(&self.physics, &mut hasher);
        }
        for walker in self.walkers.values() {
            walker.hash(&mut hasher);
        }
        hasher.finish()
    }
}

/// Random number in `0.0..1.0`. 24 bits fit an f32 exactly, so nothing is rounded.
fn unit(rng: &mut ChaCha8Rng) -> f32 {
    (rng.next_u32() >> 8) as f32 / (1u32 << 24) as f32
}
