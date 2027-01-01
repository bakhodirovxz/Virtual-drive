//! Pure simulation: no networking, rendering, clock or I/O.
//!
//! The same seed and the same inputs give the same state on every platform. The caller
//! decides when to call [`World::step`]; each call advances time by exactly [`STEP_SECONDS`].

mod hash;

use hash::StateHasher;
use rand_chacha::ChaCha8Rng;
use rand_chacha::rand_core::{Rng, SeedableRng};
use rapier3d::prelude::*;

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

/// Placeholder scene: boxes falling on an endless floor.
pub struct World {
    physics: PhysicsWorld,
    boxes: Vec<RigidBodyHandle>,
    rng: ChaCha8Rng,
    tick: u32,
}

impl World {
    /// Creates a world with `bodies` boxes, at most [`MAX_BODIES`].
    pub fn new(seed: u32, bodies: u32) -> Self {
        let mut rng = ChaCha8Rng::seed_from_u64(u64::from(seed));
        let mut physics = PhysicsWorld::new();
        physics.integration_parameters.dt = STEP_SECONDS;
        physics.insert(
            RigidBodyBuilder::fixed(),
            ColliderBuilder::halfspace(rapier3d::na::Unit::new_unchecked(Vector::Y)),
        );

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
                    .rotation(rotation);
                physics.insert(body, ColliderBuilder::cuboid(x, y, z)).0
            })
            .collect();

        Self {
            physics,
            boxes,
            rng,
            tick: 0,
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
        self.physics.step();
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
        hasher.finish()
    }
}

/// Random number in `0.0..1.0`. 24 bits fit an f32 exactly, so nothing is rounded.
fn unit(rng: &mut ChaCha8Rng) -> f32 {
    (rng.next_u32() >> 8) as f32 / (1u32 << 24) as f32
}
