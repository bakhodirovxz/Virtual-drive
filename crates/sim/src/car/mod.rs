//! A car on four springs. The body is a rigid body of the physics engine. The wheels are not:
//! each one feels for the ground with rays, and then pushes the body with its spring and tyre.

mod spec;

use crate::STEP_SECONDS as DT;
use crate::hash::StateHasher;
use crate::surface::{Surface, Weather};
use rapier3d::na::{ComplexField, RealField};
use rapier3d::prelude::*;
pub use spec::{CarError, CarSpec};
use std::f32::consts::{PI, TAU};

/// Numbers per car in [`crate::World::write_cars`]: place x, y, z and rotation x, y, z, w; then
/// for each wheel (front left, front right, rear left, rear right) how far it is above its
/// resting place, how far it has rolled in radians, sideways over forward of its steering, how
/// much it slides (1 is the limit of grip), and the surface below it or -1; then speed in m/s,
/// engine speed in rpm, gear (-1 is reverse), pedal, fuel in litres and damage from 0 to 1.
pub const FLOATS_PER_CAR: usize = 7 + 4 * 5 + 6;

const GRAVITY: f32 = 9.81;
const AIR: f32 = 1.2; // kg per cubic metre
/// Wheels and engine turn so quickly that they need shorter steps than the body.
const PARTS: u32 = 4;
const PART: f32 = DT / PARTS as f32;
const TO_RPM: f32 = 30.0 / PI;

/// Where the rays of a wheel go down, as a share of its radius in front of its middle, and how
/// high the tyre is there, also as a share. Three rays let it climb a kerb instead of jumping.
const RAYS: [[f32; 2]; 3] = [[0.0, 1.0], [0.7, 0.714_142_9], [-0.7, 0.714_142_9]];
/// How much a step in front of a wheel pushes it back, compared with a stiff round wheel.
const STEP_PUSH: f32 = 0.5;
/// Ground steeper than this is a wall to the wheels: the cosine of its angle.
const STEEPEST: f32 = 0.35;
/// Below the first speed a tyre acts like a spring, above the second one it slips. In m/s.
const SPRING_TO_SLIP: [f32; 2] = [1.0, 3.0];
/// That spring as bounces in radians per second of the weight on the wheel, and its damping.
const TYRE_SPRING: [f32; 2] = [18.0, 0.5];
/// Largest share of a wheel's sliding that its tyre takes away in one step. More would make it
/// slide the other way, and the car would shake.
const CALM: f32 = 0.5;
/// A pedal is pressed from here on.
const PRESSED: f32 = 0.05;
/// The car counts as standing below this speed in m/s.
const STANDING: f32 = 0.3;
/// The brake pedal must be held this long in a standing car before it drives backwards.
const BEFORE_REVERSE: f32 = 0.4;

/// What the driver does. Anything may arrive here, so [`Controls::sanitised`] comes first.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Controls {
    /// -1 is fully left and 1 fully right.
    pub steer: f32,
    /// From 0 to 1. In reverse the two pedals change places.
    pub throttle: f32,
    pub brake: f32,
    pub handbrake: f32,
    /// Keeps braking wheels from locking.
    pub abs: bool,
    /// Keeps the car from spinning round, and its wheels from spinning on the spot.
    pub stability: bool,
}

impl Controls {
    /// Nobody in the car.
    pub const PARKED: Self = Self {
        steer: 0.0,
        throttle: 0.0,
        brake: 0.0,
        handbrake: 1.0,
        abs: true,
        stability: true,
    };

    fn sanitised(self) -> Self {
        let limit = |value: f32, low: f32| {
            if value.is_finite() {
                value.clamp(low, 1.0)
            } else {
                0.0
            }
        };
        Self {
            steer: limit(self.steer, -1.0),
            throttle: limit(self.throttle, 0.0),
            brake: limit(self.brake, 0.0),
            handbrake: limit(self.handbrake, 0.0),
            ..self
        }
    }
}

#[derive(Clone, Copy, Default)]
struct Wheel {
    /// Radians per second, and the angle so far.
    spin: f32,
    angle: f32,
    /// Sideways over forward.
    steer: f32,
    /// Above the resting place, in metres.
    height: f32,
    /// Bend of the standing tyre, along and across the wheel.
    bend: [f32; 2],
    /// 1 is the slip with the best grip, more is sliding.
    slip: f32,
    surface: Option<u8>,
}

/// A wheel that touches the ground during this step.
#[derive(Clone, Copy)]
struct Contact {
    /// Above the resting place of the wheel, in metres.
    height: f32,
    point: Vector,
    normal: Vector,
    forward: Vector,
    side: Vector,
    /// Of the body at this point, in m/s.
    velocity: Vector,
    surface: u8,
}

/// What the tyre of a touching wheel works with during this step.
#[derive(Clone, Copy, Default)]
struct Tyre {
    /// Speed over the ground along and across the wheel, in m/s.
    speed: [f32; 2],
    /// Largest force that it can hold, in newtons.
    hold: f32,
    /// Share of its usual weight, at most 1.
    weight: f32,
    /// Slows the wheel down, in newton metres.
    rolling: f32,
}

pub(crate) struct Car {
    spec: CarSpec,
    pub(crate) body: RigidBodyHandle,
    controls: Controls,
    wheels: [Wheel; 4],
    steer: f32,
    /// 0 is the first gear.
    gear: usize,
    reverse: bool,
    shifting: f32,
    held_standing: f32,
    rpm: f32,
    pedal: f32,
    fuel: f32,
    damage: f32,
}

fn mix([from, to]: [f32; 2], share: f32) -> f32 {
    from + (to - from) * share
}

/// 0 at the first number, 1 at the second one, and smooth between them.
fn smooth([from, to]: [f32; 2], value: f32) -> f32 {
    let share = ((value - from) / (to - from)).clamp(0.0, 1.0);
    share * share * (3.0 - 2.0 * share)
}

/// Share of the full grip that a tyre gives at this slip. It is best at 1.
fn hold(slip: f32, slide: f32) -> f32 {
    let bend = 2.0 * slip / (1.0 + slip * slip);
    if slip < 1.0 {
        bend
    } else {
        slide + (1.0 - slide) * bend
    }
}

impl Car {
    /// `at` is the point on the ground below the middle of the wheels. With `yaw` 0 the car
    /// looks north, and a growing `yaw` turns it to the left.
    pub(crate) fn new(physics: &mut PhysicsWorld, spec: CarSpec, at: Vector, yaw: f32) -> Self {
        let half = yaw / 2.0;
        let turn = Rotation::from_xyzw(0.0, ComplexField::sin(half), 0.0, ComplexField::cos(half));
        let body = RigidBodyBuilder::dynamic()
            .pose(Pose::from_parts(at, turn))
            .ccd_enabled(true)
            .additional_mass_properties(mass_properties(&spec));
        let body = physics.insert_body(body);
        let mut car = Self {
            body,
            controls: Controls::PARKED,
            wheels: [Wheel::default(); 4],
            steer: 0.0,
            gear: 0,
            reverse: false,
            shifting: 0.0,
            held_standing: 0.0,
            rpm: 0.0,
            pedal: 0.0,
            fuel: spec.tank,
            damage: 0.0,
            spec,
        };
        car.build_body(physics);
        car
    }

    fn build_body(&mut self, physics: &mut PhysicsWorld) {
        let spec = &self.spec;
        let middle = spec.length / 2.0 - spec.front_overhang - spec.wheelbase / 2.0;
        let (low, high) = (spec.waist - spec.clearance, spec.height - spec.waist);
        let [cabin, behind] = spec.cabin;
        let lower = ColliderBuilder::cuboid(spec.width / 2.0, low / 2.0, spec.length / 2.0)
            .translation(Vector::new(0.0, spec.clearance + low / 2.0, middle));
        let upper = ColliderBuilder::cuboid(spec.width * 0.42, high.max(0.1) / 2.0, cabin / 2.0)
            .translation(Vector::new(0.0, spec.waist + high / 2.0, behind));
        for part in [lower, upper] {
            physics.insert_collider(part.density(0.0).friction(0.3), Some(self.body));
        }
    }

    /// Takes new numbers while the car stands on the road. Used for tuning.
    pub(crate) fn set_spec(&mut self, physics: &mut PhysicsWorld, spec: CarSpec) {
        let old = physics.bodies[self.body].colliders().to_vec();
        for collider in old {
            physics.remove_collider(collider);
        }
        physics.bodies[self.body].set_additional_mass_properties(mass_properties(&spec), true);
        self.gear = self.gear.min(spec.gears.len() - 1);
        self.fuel = self.fuel.min(spec.tank);
        self.spec = spec;
        self.build_body(physics);
    }

    /// Direction of the nose on the map, growing to the left.
    pub(crate) fn yaw(&self, physics: &PhysicsWorld) -> f32 {
        let ahead = physics.bodies[self.body].rotation() * -Vector::Z;
        RealField::atan2(-ahead.x, -ahead.z)
    }

    /// Metres between a point and the outline of the car on the map. Far above or below it, it
    /// is out of reach.
    pub(crate) fn distance(&self, physics: &PhysicsWorld, point: Vector) -> f32 {
        let spec = &self.spec;
        let local = physics.bodies[self.body]
            .position()
            .inverse_transform_point(point);
        if local.y.abs() > spec.height {
            return f32::MAX;
        }
        let middle = spec.length / 2.0 - spec.front_overhang - spec.wheelbase / 2.0;
        length([
            (local.x.abs() - spec.width / 2.0).max(0.0),
            ((local.z - middle).abs() - spec.length / 2.0).max(0.0),
        ])
    }

    /// From where to where somebody gets out, seen from the car: through the driver's door, the
    /// other doors, and at last over the tail and the nose. `space` is kept to its sides.
    pub(crate) fn ways_out(&self, space: f32) -> [[Vector; 2]; 6] {
        let spec = &self.spec;
        let [cabin, behind] = spec.cabin;
        let (front, rear) = (behind - cabin * 0.1, behind + cabin * 0.25);
        let side = spec.width / 2.0 + space;
        let nose = -(spec.wheelbase / 2.0 + spec.front_overhang);
        let tail = nose + spec.length;
        let way = |x: f32, z: f32, from: f32| [Vector::new(0.0, 0.0, from), Vector::new(x, 0.0, z)];
        [
            way(-side, front, front),
            way(side, front, front),
            way(-side, rear, rear),
            way(side, rear, rear),
            way(0.0, tail + space, rear),
            way(0.0, nose - space, front),
        ]
    }

    pub(crate) fn set_controls(&mut self, controls: Controls) {
        self.controls = controls.sanitised();
    }

    /// Gas and brake after automatic reversing and holding, both from 0 to 1.
    fn pedals(&mut self, speed: f32) -> [f32; 2] {
        let Controls {
            throttle, brake, ..
        } = self.controls;
        let [onward, back] = if self.reverse {
            [brake, throttle]
        } else {
            [throttle, brake]
        };
        let standing = speed.abs() < STANDING;
        let turning_back = standing && back > PRESSED && onward <= PRESSED;
        self.held_standing = if turning_back {
            self.held_standing + DT
        } else {
            0.0
        };
        // Out of reverse it goes at once, into reverse only when the driver insists.
        if turning_back && (self.reverse || self.held_standing > BEFORE_REVERSE) {
            self.reverse = !self.reverse;
            self.gear = 0;
            self.held_standing = 0.0;
            return [back, 0.0];
        }
        if standing && onward <= PRESSED && back <= PRESSED {
            return [0.0, 1.0]; // nobody wants to roll down the hill
        }
        [onward, back]
    }

    fn change_gear(&mut self, speed: f32, gas: f32) {
        self.shifting = (self.shifting - DT).max(0.0);
        if self.reverse || self.shifting > 0.0 {
            return;
        }
        // By the speed of the car, because spinning wheels are no reason to change up.
        let spec = &self.spec;
        let rpm = |gear: usize| speed.abs() / spec.radius * spec.gears[gear] * TO_RPM;
        let up = mix(spec.shift_up, gas);
        let next = if self.gear + 1 < spec.gears.len() && rpm(self.gear) > up {
            self.gear + 1
        } else if self.gear > 0
            && rpm(self.gear) < mix(spec.shift_down, gas)
            && rpm(self.gear - 1) < up * 0.95
        {
            self.gear - 1
        } else {
            return;
        };
        self.gear = next;
        self.shifting = spec.shift_seconds;
    }

    /// Finds the ground below one wheel, and its height above the resting place.
    fn feel(&self, physics: &PhysicsWorld, index: usize) -> Option<Contact> {
        let spec = &self.spec;
        let pose = physics.bodies[self.body].position();
        let (side, along) = place(index);
        let middle = Vector::new(side * spec.track / 2.0, 0.0, along * spec.wheelbase / 2.0);
        let steer = self.wheels[index].steer;
        let long = length([1.0, steer]);
        let ahead = Vector::new(steer / long, 0.0, -1.0 / long);

        let top = spec.radius + spec.travel + 0.3;
        let filter = QueryFilter::new().exclude_rigid_body(self.body);
        let up = pose.rotation * Vector::Y;
        let mut best: Option<(f32, Vector, Vector, ColliderHandle)> = None;
        for (i, [offset, share]) in RAYS.into_iter().enumerate() {
            // A few millimetres aside, because a ray exactly along a grid line of the ground
            // passes through it.
            let aside = Vector::new(0.003 * (i as f32 + 1.0), 0.0, 0.002);
            let foot = middle + ahead * (offset * spec.radius);
            let ray = Ray::new(pose.transform_point(foot + aside + Vector::Y * top), -up);
            let Some((collider, hit)) =
                physics.cast_ray_and_get_normal(&ray, top + 0.5, true, filter)
            else {
                continue;
            };
            let ground = top - hit.time_of_impact;
            let height = ground + (share - 1.0) * spec.radius;
            let flat = hit.normal.dot(up) > STEEPEST && hit.normal.y > STEEPEST;
            if flat && best.is_none_or(|(highest, ..)| height > highest) {
                let lean = pose.rotation * ahead * (-offset * STEP_PUSH);
                let normal = (hit.normal + lean).normalize();
                let point = pose.transform_point(foot + Vector::Y * ground);
                best = Some((height, point, normal, collider));
            }
        }
        let (height, point, normal, collider) = best?;
        let forward = pose.rotation * ahead;
        let forward = (forward - normal * forward.dot(normal)).normalize();
        Some(Contact {
            height,
            point,
            normal,
            forward,
            side: forward.cross(normal),
            velocity: physics.bodies[self.body].velocity_at_point(point),
            surface: physics.colliders[collider].user_data as u8,
        })
    }

    /// Pushes the body with springs, tyres and air for one step. Comes before the physics step.
    pub(crate) fn drive(&mut self, physics: &mut PhysicsWorld, surfaces: &[Surface], now: Weather) {
        let idle = self.controls.handbrake > PRESSED
            && self.controls.throttle <= PRESSED
            && self.controls.brake <= PRESSED;
        if idle && physics.bodies[self.body].is_sleeping() {
            return;
        }
        let body = &physics.bodies[self.body];
        let velocity = body.linvel();
        let turning = body.angvel().dot(body.rotation() * Vector::Y);
        let speed = velocity.dot(body.rotation() * -Vector::Z);

        let [gas, brake] = self.pedals(speed);
        self.pedal = gas;
        self.change_gear(speed, gas);
        self.turn_wheels();

        let contacts: [Option<Contact>; 4] = std::array::from_fn(|i| self.feel(physics, i));
        let loads = self.loads(&contacts);
        let mut tyres = [Tyre::default(); 4];
        for (i, contact) in contacts.iter().enumerate() {
            let wheel = &mut self.wheels[i];
            wheel.surface = contact.map(|c| c.surface);
            // A wheel in the air hangs as low as its spring lets it.
            let lowest = -GRAVITY / square(TAU * self.spec.spring[i / 2]);
            wheel.height = contact.map_or(lowest, |c| c.height).max(lowest);
            let Some(contact) = contact else { continue };
            let surface = surfaces.get(usize::from(contact.surface)).copied();
            let surface = surface.unwrap_or(Surface::ROAD);
            let usual = self.usual_load(i);
            let moving = contact.velocity;
            let more = (loads[i] / usual - 1.0).clamp(-0.5, 1.0);
            tyres[i] = Tyre {
                speed: [moving.dot(contact.forward), moving.dot(contact.side)],
                hold: self.spec.grip
                    * surface.grip[now as usize]
                    * (1.0 - self.spec.load_loss * more)
                    * loads[i],
                weight: (loads[i] / usual).min(1.0),
                rolling: surface.rolling * loads[i] * self.spec.radius,
            };
        }

        let brakes = self.brakes(brake, speed, turning, &tyres);
        let mut pushes = [[0.0; 2]; 4];
        for _ in 0..PARTS {
            self.turn(gas, &brakes, &tyres, &mut pushes);
        }
        self.fuel = (self.fuel - self.spec.fuel_idle / 3600.0 * DT).max(0.0);

        let wake = !idle;
        let air = velocity * (-0.5 * AIR * self.spec.drag_area * velocity.length());
        let body = &mut physics.bodies[self.body];
        // Forces and not impulses: the engine spreads them over the step together with gravity.
        // An impulse acts before gravity does, and a car on a slope would creep uphill.
        body.reset_forces(wake);
        body.reset_torques(wake);
        body.add_force(air, wake);
        for ((contact, load), [along, across]) in contacts.iter().zip(loads).zip(pushes) {
            if let Some(c) = contact {
                let push = c.normal * load + c.forward * along + c.side * across;
                body.add_force_at_point(push, c.point, wake);
            }
        }
    }

    fn turn_wheels(&mut self) {
        let spec = &self.spec;
        let most = spec.steer_limit * spec.steer_speed * DT;
        let wish = self.controls.steer * spec.steer_limit;
        self.steer += (wish - self.steer).clamp(-most, most);
        for (i, wheel) in self.wheels.iter_mut().enumerate().take(2) {
            // The inner wheel runs on a smaller circle, so it turns further.
            let inner = place(i).0 * self.steer * spec.track / (2.0 * spec.wheelbase);
            wheel.steer = self.steer / (1.0 - inner);
        }
    }

    /// Weight on a wheel while the car stands on flat ground, in newtons.
    fn usual_load(&self, index: usize) -> f32 {
        let front = self.spec.front_weight;
        let share = if index < 2 { front } else { 1.0 - front };
        self.spec.mass * GRAVITY * share / 2.0
    }

    /// Force of each spring with its damper, in newtons.
    fn loads(&self, contacts: &[Option<Contact>; 4]) -> [f32; 4] {
        let spec = &self.spec;
        std::array::from_fn(|i| {
            let Some(contact) = &contacts[i] else {
                return 0.0;
            };
            let mass = self.usual_load(i) / GRAVITY;
            let bounce = TAU * spec.spring[i / 2];
            let spring = mass * square(bounce);
            let squeezed = contact.height + GRAVITY / square(bounce);
            if squeezed <= 0.0 {
                return 0.0;
            }
            let other = contacts[i ^ 1].map_or(-GRAVITY / square(bounce), |c| c.height);
            let force = spring * squeezed
                // The rubber at the end of the travel.
                + 8.0 * spring * (contact.height - spec.travel).max(0.0)
                + spring * spec.roll_bar * (contact.height - other)
                - 2.0 * spec.damping * bounce * mass * contact.velocity.dot(contact.normal);
            force.clamp(0.0, self.usual_load(i) * 6.0)
        })
    }

    /// Braking torque of each wheel: what the driver asks for, and what keeps the car straight.
    fn brakes(&self, pedal: f32, speed: f32, turning: f32, tyres: &[Tyre; 4]) -> [[f32; 2]; 4] {
        let spec = &self.spec;
        let mut brakes: [[f32; 2]; 4] = std::array::from_fn(|i| {
            let share = [spec.front_brake, 1.0 - spec.front_brake][i / 2];
            let hand = if i < 2 { 0.0 } else { self.controls.handbrake };
            [
                pedal * spec.brake_force * share / 2.0 * spec.radius,
                hand * spec.handbrake_force / 2.0 * spec.radius,
            ]
        });
        // The wheels point somewhere, and the car should turn just as fast. When it turns
        // faster, its tail is coming round: braking the outer front wheel pulls it back.
        if self.controls.stability && speed > 5.0 && self.controls.handbrake <= PRESSED {
            let hold: f32 = tyres.iter().map(|t| t.hold).sum();
            let most = hold / (spec.mass * speed);
            let right = -turning;
            let wish = (speed * self.steer / spec.wheelbase).clamp(-most, most);
            let excess = if right.abs() > wish.abs() || right * wish < 0.0 {
                (right - wish).abs() - 0.08
            } else {
                0.0
            };
            if excess > 0.0 {
                let outer = usize::from(right < 0.0);
                brakes[outer][0] += (excess * 4.0).min(1.0) * tyres[outer].hold * spec.radius;
            }
        }
        brakes
    }

    /// Turns engine and wheels for a part of a step, and adds what the tyres push meanwhile.
    fn turn(
        &mut self,
        gas: f32,
        brakes: &[[f32; 2]; 4],
        tyres: &[Tyre; 4],
        pushes: &mut [[f32; 2]; 4],
    ) {
        let spec = &self.spec;
        let share = |i: usize| [spec.front_drive, 1.0 - spec.front_drive][i / 2] / 2.0;
        let ratio = if self.reverse {
            -spec.reverse
        } else {
            spec.gears[self.gear]
        };
        let spin: f32 = (0..4).map(|i| share(i) * self.wheels[i].spin).sum();
        let gas = if self.controls.stability {
            let worst = (0..4).filter(|&i| share(i) > 0.0 && tyres[i].hold > 0.0);
            let worst = worst.map(|i| {
                let speed = tyres[i].speed[0];
                let over = (self.wheels[i].spin * spec.radius - speed) * ratio.signum();
                over / (speed.abs().max(2.0) * spec.best_slip[0])
            });
            gas * (2.0 - worst.fold(0.0, f32::max)).clamp(0.1, 1.0)
        } else {
            gas
        };

        // Below the launch speed the clutch slips, and the engine turns faster than the wheels.
        let driven = spin * ratio * TO_RPM;
        let slipping = mix([spec.idle, spec.launch.max(spec.idle)], gas);
        let connected = self.shifting == 0.0;
        let locked = connected && driven > slipping;
        let rpm = driven.clamp(slipping, spec.limit);
        let drag = spec.engine_drag * rpm / spec.limit;
        let torque = if !connected {
            0.0
        } else if self.fuel <= 0.0 || driven > spec.limit {
            if locked { -drag } else { 0.0 }
        } else {
            let pull = gas * spec.torque_at(rpm) * (1.0 - 0.6 * self.damage);
            let kilowatts = pull * rpm / TO_RPM / 1000.0;
            let burnt = kilowatts * spec.fuel_per_kwh * PART / 3600.0;
            self.fuel = (self.fuel - burnt).max(0.0);
            pull - if locked { (1.0 - gas) * drag } else { 0.0 }
        };
        // The needle of the rev counter follows a little later.
        let target = if connected {
            rpm
        } else {
            spec.idle.max(self.rpm * 0.9)
        };
        self.rpm += (target - self.rpm) * 0.08;

        for i in 0..4 {
            let wheel = &mut self.wheels[i];
            let tyre = &tyres[i];
            let drive = torque * ratio * spec.efficiency * share(i);
            let engine = if locked {
                spec.engine_inertia * ratio * ratio * share(i)
            } else {
                0.0
            };
            let inertia = spec.wheel_inertia + engine;
            let mass = spec.mass * [spec.front_weight, 1.0 - spec.front_weight][i / 2] / 2.0;
            let radius = spec.radius;
            let [along, across] = tyre.speed;

            // How strongly the tyre answers to sliding, in newtons per m/s. A fast wheel has a
            // curve of slip and grip, a standing one is a spring, and between them both count.
            let fastest = along
                .abs()
                .max(across.abs())
                .max((wheel.spin * radius).abs());
            let fast = smooth(SPRING_TO_SLIP, fastest);
            let road = along.abs().max(2.0);
            let wish = [wheel.spin * radius - along, -across];
            let slips = [0, 1].map(|a| wish[a] / (road * spec.best_slip[a]));
            let slip = length(slips);
            let grip = tyre.hold * hold(slip, spec.slide) / slip.max(1e-3);
            let most = CALM * mass / DT;
            let [bounce, damping] = TYRE_SPRING;
            let spring = mass * square(bounce) * tyre.weight;
            let damper = 2.0 * damping * mass * bounce * tyre.weight;
            let answer = [0, 1].map(|a| {
                let curve = (grip / (road * spec.best_slip[a])).min(most);
                mix([spring * PART + damper, curve], fast)
            });
            let bent = wheel.bend.map(|bend| (1.0 - fast) * spring * bend);

            // The new speed of the wheel appears on both sides of its equation. Solving for it,
            // instead of using the old speed, keeps a light wheel from shaking.
            let heavy = inertia + PART * square(radius) * answer[0];
            let pushed = drive - radius * (bent[0] - answer[0] * along);
            let free = (inertia * wheel.spin + PART * pushed) / heavy;
            let [foot, hand] = brakes[i];
            let locking = (along - wheel.spin * radius) * along.signum();
            let locking = locking / (road * spec.best_slip[0]);
            let foot = if self.controls.abs && along.abs() > 2.0 {
                foot * (2.0 - locking).clamp(0.0, 1.0)
            } else {
                foot
            };
            let slower = PART * (foot + hand + tyre.rolling) / heavy;
            wheel.spin = free.signum() * (free.abs() - slower).max(0.0);
            wheel.angle = (wheel.angle + wheel.spin * PART) % TAU;

            let wish = [wheel.spin * radius - along, -across];
            let force = [0, 1].map(|a| bent[a] + answer[a] * wish[a]);
            let size = length(force);
            let kept = if size > tyre.hold {
                tyre.hold / size
            } else {
                1.0
            };
            for a in [0, 1] {
                pushes[i][a] += force[a] * kept / PARTS as f32;
                wheel.bend[a] = if fast < 1.0 && tyre.hold > 0.0 {
                    (wheel.bend[a] + wish[a] * PART) * kept
                } else {
                    0.0
                };
            }
            wheel.slip = if tyre.hold > 0.0 {
                mix([size / tyre.hold, slip], fast)
            } else {
                0.0
            };
        }
    }

    /// Looks at what the body has hit. Comes after the physics step.
    pub(crate) fn feel_crash(&mut self, physics: &PhysicsWorld) {
        let body = &physics.bodies[self.body];
        let pairs = body
            .colliders()
            .iter()
            .flat_map(|&part| physics.contact_pairs_with(part));
        let push: f32 = pairs.map(ContactPair::total_impulse_magnitude).sum();
        let [harmless, ruinous] = [self.spec.harmless_crash, self.spec.ruinous_crash];
        let hurt = (push / self.spec.mass - harmless) / (ruinous - harmless);
        if hurt > 0.0 {
            self.damage = (self.damage + hurt).min(1.0);
        }
    }

    pub(crate) fn write(&self, physics: &PhysicsWorld, out: &mut Vec<f32>) {
        let body = &physics.bodies[self.body];
        let (p, r) = (body.translation(), body.rotation());
        out.extend([p.x, p.y, p.z, r.x, r.y, r.z, r.w]);
        for wheel in &self.wheels {
            let surface = wheel.surface.map_or(-1.0, f32::from);
            out.extend([wheel.height, wheel.angle, wheel.steer, wheel.slip, surface]);
        }
        let gear = if self.reverse {
            -1.0
        } else {
            self.gear as f32 + 1.0
        };
        let speed = body.linvel().dot(r * -Vector::Z);
        out.extend([speed, self.rpm, gear, self.pedal, self.fuel, self.damage]);
    }

    pub(crate) fn hash(&self, physics: &PhysicsWorld, hasher: &mut StateHasher) {
        let body = &physics.bodies[self.body];
        let (p, r) = (body.translation(), body.rotation());
        let (v, w) = (body.linvel(), body.angvel());
        for value in [
            p.x, p.y, p.z, r.x, r.y, r.z, r.w, v.x, v.y, v.z, w.x, w.y, w.z,
        ] {
            hasher.write(&value.to_bits().to_le_bytes());
        }
        for wheel in &self.wheels {
            for value in [wheel.spin, wheel.angle, wheel.bend[0], wheel.bend[1]] {
                hasher.write(&value.to_bits().to_le_bytes());
            }
        }
        for value in [
            self.steer,
            self.shifting,
            self.held_standing,
            self.rpm,
            self.fuel,
            self.damage,
        ] {
            hasher.write(&value.to_bits().to_le_bytes());
        }
        hasher.write(&[self.gear as u8, u8::from(self.reverse)]);
    }
}

fn square(value: f32) -> f32 {
    value * value
}

fn length([a, b]: [f32; 2]) -> f32 {
    ComplexField::sqrt(a * a + b * b)
}

/// Where a wheel sits: -1 is left and 1 right, -1 is in front and 1 behind.
fn place(index: usize) -> (f32, f32) {
    let side = if index.is_multiple_of(2) { -1.0 } else { 1.0 };
    (side, if index < 2 { -1.0 } else { 1.0 })
}

/// As heavy as a box of the same size, with the centre of mass where the file puts it.
fn mass_properties(spec: &CarSpec) -> MassProperties {
    let [x, y, z] = [spec.width, spec.height - spec.clearance, spec.length].map(square);
    let behind = spec.wheelbase * (0.5 - spec.front_weight);
    MassProperties::new(
        Vector::new(0.0, spec.centre_height, behind),
        spec.mass,
        Vector::new(y + z, x + z, x + y) * (spec.mass / 12.0),
    )
}
