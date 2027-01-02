//! Somebody on foot: a capsule that walks, runs, jumps, climbs kerbs, and gets into cars.

use crate::STEP_SECONDS as DT;
use crate::car::{Car, CarError};
use crate::hash::StateHasher;
use crate::{CarId, Map};
use rapier3d::control::{CharacterLength, KinematicCharacterController};
use rapier3d::na::{ComplexField, RealField};
use rapier3d::parry::query::ShapeCastOptions;
use rapier3d::parry::shape::{Ball, Capsule};
use rapier3d::prelude::*;
use std::collections::BTreeMap;
use std::f32::consts::{PI, TAU};

/// Numbers per walker in [`crate::World::write_walkers`]: place of the feet x, y, z; yaw;
/// velocity x, y, z in m/s; 1 on the ground and 0 in the air; the car they sit in or -1; and
/// the car they could get into or -1.
pub const FLOATS_PER_WALKER: usize = 10;

const GRAVITY: f32 = 9.81;
/// Nobody falls faster than this, in m/s.
const FASTEST_FALL: f32 = 50.0;
/// Air between the capsule and everything else, in metres.
const GAP: f32 = 0.02;
/// How far below the feet the ground may be while walking down a slope or a kerb.
const SNAP: f32 = 0.3;
/// A car that lies on its side or roof cannot be used. Upwards part of its own up.
const UPRIGHT: f32 = 0.5;
/// The ground beside a car may be this much higher or lower than the ground below it.
const UNEVEN: f32 = 0.7;
/// Height at which somebody slips out of the car, above its wheels.
const SEAT: f32 = 0.8;

/// The numbers of `packages/content/walker.json`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct WalkerSpec {
    radius: f32,
    height: f32,
    walk: f32,
    run: f32,
    /// In m/s per second, and the share of it that is left in the air.
    acceleration: f32,
    air_control: f32,
    /// Radians per second.
    turn: f32,
    /// Upwards, in m/s.
    jump: f32,
    step: f32,
    /// Radians.
    slope: f32,
    /// Distance from the side of a car at which its door can be opened.
    reach: f32,
    /// Nobody gets in or out above this speed of the car, in m/s.
    car_speed: f32,
}

impl WalkerSpec {
    /// Collects the numbers like [`crate::CarSpec::read`].
    pub fn read(number: &dyn Fn(&str) -> Option<f32>) -> Result<Self, CarError> {
        let get = |path: &str, low: f32, high: f32| match number(path) {
            Some(value) if (low..=high).contains(&value) => Ok(value),
            _ => Err(CarError(path.to_owned())),
        };
        let radius = get("radius", 0.1, 0.5)?;
        Ok(Self {
            radius,
            height: get("height", radius * 2.0 + 0.1, 2.5)?,
            walk: get("walk", 0.1, 5.0)?,
            run: get("run", 0.1, 12.0)?,
            acceleration: get("acceleration", 1.0, 100.0)?,
            air_control: get("air_control", 0.0, 1.0)?,
            turn: get("turn_degrees", 45.0, 3600.0)? * PI / 180.0,
            jump: ComplexField::sqrt(2.0 * GRAVITY * get("jump", 0.0, 2.0)?),
            step: get("step", 0.0, 0.6)?,
            slope: get("slope_degrees", 10.0, 70.0)? * PI / 180.0,
            reach: get("reach", 0.2, 4.0)?,
            car_speed: get("car_speed", 0.0, 10.0)?,
        })
    }

    fn capsule(&self) -> Capsule {
        Capsule::new_y(self.height / 2.0 - self.radius, self.radius)
    }

    /// Where the middle of the capsule is when the feet stand here.
    fn middle(&self, feet: Vector) -> Vector {
        feet + Vector::Y * (self.height / 2.0 + GAP)
    }
}

/// What a walker wants from the next step on.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Stride {
    /// Direction east and south. Longer than 1 counts as 1.
    pub towards: [f32; 2],
    pub run: bool,
    /// Jumps once each time it changes from `false` to `true`.
    pub jump: bool,
}

impl Stride {
    /// Strides come from clients, so they may hold anything, including NaN.
    fn sanitised(self) -> Self {
        let [x, z] = self.towards.map(|v| {
            if v.is_finite() {
                v.clamp(-1.0, 1.0)
            } else {
                0.0
            }
        });
        let long = ComplexField::sqrt(x * x + z * z).max(1.0);
        Self {
            towards: [x / long, z / long],
            ..self
        }
    }
}

pub(crate) struct Walker {
    spec: WalkerSpec,
    stride: Stride,
    jumped: bool,
    feet: Vector,
    velocity: Vector,
    yaw: f32,
    grounded: bool,
    pub(crate) car: Option<CarId>,
    near: Option<CarId>,
}

impl Walker {
    pub(crate) fn new(spec: WalkerSpec, feet: Vector, yaw: f32) -> Self {
        Self {
            spec,
            stride: Stride::default(),
            jumped: false,
            feet,
            velocity: Vector::ZERO,
            yaw,
            grounded: false,
            car: None,
            near: None,
        }
    }

    pub(crate) fn set_stride(&mut self, stride: Stride) {
        self.stride = stride.sanitised();
    }

    /// Comes after the physics step, so that cars are where they will be drawn.
    pub(crate) fn step(
        &mut self,
        physics: &PhysicsWorld,
        map: Option<&Map>,
        cars: &BTreeMap<CarId, Car>,
        taken: &[CarId],
    ) {
        if let Some(car) = self.car.and_then(|id| cars.get(&id)) {
            let pose = physics.bodies[car.body].position();
            self.feet = pose.translation;
            self.yaw = car.yaw(physics);
            self.velocity = physics.bodies[car.body].linvel();
            return;
        }
        self.car = None;
        // Over a tile that is not here they would fall for ever.
        if map.is_none_or(|map| map.has_ground(self.feet)) {
            self.walk(physics);
        }
        self.near = self.nearest_car(physics, cars, taken);
    }

    fn walk(&mut self, physics: &PhysicsWorld) {
        let spec = self.spec;
        let Stride { towards, run, jump } = self.stride;
        let fast = if run { spec.run } else { spec.walk };
        let wish = Vector::new(towards[0], 0.0, towards[1]) * fast;
        let level = Vector::new(self.velocity.x, 0.0, self.velocity.z);
        let most = spec.acceleration * DT * if self.grounded { 1.0 } else { spec.air_control };
        let change = wish - level;
        let size = change.length();
        let level = if size > most {
            level + change * (most / size)
        } else {
            wish
        };
        let rise = if !self.grounded {
            (self.velocity.y - GRAVITY * DT).max(-FASTEST_FALL)
        } else if jump && !self.jumped {
            spec.jump
        } else {
            0.0
        };
        self.jumped = jump;
        if wish != Vector::ZERO {
            let turn = RealField::atan2(-wish.x, -wish.z) - self.yaw;
            let turn = turn - ComplexField::round(turn / TAU) * TAU;
            let most = spec.turn * DT;
            self.yaw += turn.clamp(-most, most);
            self.yaw -= ComplexField::round(self.yaw / TAU) * TAU;
        }

        let rising = rise > 0.0;
        let feet = self.feet;
        let controller = KinematicCharacterController {
            offset: CharacterLength::Absolute(GAP),
            max_slope_climb_angle: spec.slope,
            min_slope_slide_angle: spec.slope,
            snap_to_ground: (self.grounded && !rising).then_some(CharacterLength::Absolute(SNAP)),
            ..Default::default()
        };
        let wanted = (level + Vector::Y * rise) * DT;
        let moved = controller.move_shape(
            DT,
            &physics.query_pipeline(),
            &spec.capsule(),
            &Pose::from_translation(spec.middle(feet)),
            wanted,
            |_| {},
        );
        let went = Vector::new(moved.translation.x, 0.0, moved.translation.z).length();
        if self.grounded
            && !rising
            && went < level.length() * DT * 0.95
            && let Some(up) = self.step_up(physics, level)
        {
            self.feet = up;
            self.velocity = level;
            return;
        }
        self.feet = feet + moved.translation;
        self.grounded = moved.grounded && !rising;
        // A wall takes the speed away, and so does a ceiling.
        let real = moved.translation / DT;
        let real_level = Vector::new(real.x, 0.0, real.z);
        let kept = if real_level.length() < level.length() {
            real_level
        } else {
            level
        };
        let rise = if self.grounded {
            0.0
        } else if rising {
            rise.min(real.y.max(0.0))
        } else {
            rise
        };
        self.velocity = kept + Vector::Y * rise;
    }

    /// Climbs a kerb or a stair that is in the way. The round foot of the capsule rolls over its
    /// edge, so this happens over several steps and not with a jolt.
    fn step_up(&self, physics: &PhysicsWorld, level: Vector) -> Option<Vector> {
        let spec = &self.spec;
        let filter = QueryFilter::default();
        let ahead = level.normalize() * (spec.radius + 0.08);
        let over = spec.step + 0.05;
        let ray = Ray::new(self.feet + ahead + Vector::Y * over, -Vector::Y);
        let (_, hit) = physics.cast_ray_and_get_normal(&ray, over, true, filter)?;
        let high = over - hit.time_of_impact;
        // The side of a steep hill is no stair.
        if !(0.01..=spec.step).contains(&high) || hit.normal.y < ComplexField::cos(spec.slope) {
            return None;
        }
        let raised = self.feet + Vector::Y * (high + GAP) + level * DT;
        let body = Pose::from_translation(spec.middle(raised));
        let capsule = spec.capsule();
        if physics
            .intersect_shape(body, &capsule, filter)
            .next()
            .is_some()
        {
            return None;
        }
        let options = ShapeCastOptions {
            max_time_of_impact: high + GAP,
            target_distance: GAP,
            ..ShapeCastOptions::default()
        };
        let down = physics.cast_shape(&body, -Vector::Y, &capsule, options, filter);
        let down = down.map_or(high + GAP, |(_, hit)| hit.time_of_impact);
        Some(raised - Vector::Y * down)
    }

    fn nearest_car(
        &self,
        physics: &PhysicsWorld,
        cars: &BTreeMap<CarId, Car>,
        taken: &[CarId],
    ) -> Option<CarId> {
        let free = cars
            .iter()
            .filter(|(id, car)| !taken.contains(id) && self.can_use(physics, car));
        let far = free.map(|(&id, car)| (id, car.distance(physics, self.feet)));
        far.filter(|&(_, far)| far < self.spec.reach)
            .min_by(|a, b| a.1.total_cmp(&b.1))
            .map(|(id, _)| id)
    }

    fn can_use(&self, physics: &PhysicsWorld, car: &Car) -> bool {
        let body = &physics.bodies[car.body];
        let up = body.rotation() * Vector::Y;
        up.y > UPRIGHT && body.linvel().length() <= self.spec.car_speed
    }

    pub(crate) fn near(&self) -> Option<CarId> {
        self.near
    }

    /// In the car at once, from wherever they were.
    pub(crate) fn seat(&mut self, car: CarId) {
        self.car = Some(car);
        self.near = None;
        self.stride = Stride::default();
    }

    /// Gets into the car within reach.
    pub(crate) fn enter(&mut self) -> Option<CarId> {
        if self.car.is_none()
            && let Some(car) = self.near
        {
            self.seat(car);
        }
        self.car
    }

    /// Gets out beside the car, where there is ground to stand on and room for the body, and
    /// no wall in between. Without such a place they stay in.
    pub(crate) fn leave(&mut self, physics: &PhysicsWorld, car: &Car) -> bool {
        let body = &physics.bodies[car.body];
        if body.linvel().length() > self.spec.car_speed {
            return false;
        }
        let pose = *body.position();
        let places = car.ways_out(self.spec.radius + 0.15);
        let found = places
            .into_iter()
            .find_map(|[from, to]| self.room(physics, car, &pose, from, to));
        let Some(feet) = found else { return false };
        self.feet = feet;
        self.yaw = car.yaw(physics);
        self.velocity = Vector::ZERO;
        self.grounded = true;
        self.car = None;
        true
    }

    /// The ground beside a car, if somebody can get there.
    fn room(
        &self,
        physics: &PhysicsWorld,
        car: &Car,
        pose: &Pose,
        from: Vector,
        to: Vector,
    ) -> Option<Vector> {
        let lift = Vector::Y * SEAT;
        // In the world and not in the car, which may lean.
        let (from, to) = (pose * from + lift, pose * to + lift);
        let others = QueryFilter::new().exclude_rigid_body(car.body);
        let way = to - from;
        let options = ShapeCastOptions {
            max_time_of_impact: 1.0,
            stop_at_penetration: true,
            ..ShapeCastOptions::default()
        };
        let chest = Ball::new(self.spec.radius * 0.8);
        let start = Pose::from_translation(from);
        if physics
            .cast_shape(&start, way, &chest, options, others)
            .is_some()
        {
            return None;
        }
        // Aside by some millimetres: see `World::height_below`.
        let ray = Ray::new(to + Vector::new(0.003, 0.0, 0.002), -Vector::Y);
        let (_, down) = physics.cast_ray(&ray, SEAT + UNEVEN, true, others)?;
        if (down - SEAT).abs() > UNEVEN {
            return None;
        }
        // A kerb may lie below one foot. Standing on top of it is fine as well.
        [0.0, 0.1, 0.2].into_iter().find_map(|higher| {
            let feet = to - Vector::Y * (down - higher);
            let body = Pose::from_translation(self.spec.middle(feet));
            let everything = QueryFilter::default();
            let free = physics
                .intersect_shape(body, &self.spec.capsule(), everything)
                .next()
                .is_none();
            free.then_some(feet)
        })
    }

    pub(crate) fn write(&self, out: &mut Vec<f32>) {
        let number = |car: Option<CarId>| car.map_or(-1.0, |id| id as f32);
        let (p, v) = (self.feet, self.velocity);
        out.extend([p.x, p.y, p.z, self.yaw, v.x, v.y, v.z]);
        out.extend([
            f32::from(u8::from(self.grounded)),
            number(self.car),
            number(self.near),
        ]);
    }

    pub(crate) fn hash(&self, hasher: &mut StateHasher) {
        let mut numbers = Vec::with_capacity(FLOATS_PER_WALKER);
        self.write(&mut numbers);
        numbers.push(f32::from(u8::from(self.jumped)));
        for value in numbers {
            hasher.write(&value.to_bits().to_le_bytes());
        }
    }
}
