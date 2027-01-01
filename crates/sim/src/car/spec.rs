//! What one kind of car is made of. The numbers come from `packages/content/cars/*.json`,
//! and the JSON Schema beside them explains each one.

use rapier3d::na::ComplexField;
use std::f32::consts::PI;
use std::fmt;

/// A number that is missing in the car's file, or outside of what makes sense.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CarError(pub String);

impl fmt::Display for CarError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "the car file has no usable number at {}", self.0)
    }
}

impl std::error::Error for CarError {}

#[derive(Clone, Debug, PartialEq)]
pub struct CarSpec {
    pub(super) mass: f32,
    pub(super) width: f32,
    pub(super) height: f32,
    pub(super) length: f32,
    pub(super) front_overhang: f32,
    pub(super) clearance: f32,
    /// Top of the lower half of the body. The cabin is the narrower half above it.
    pub(super) waist: f32,
    /// Length of the cabin, and how far its middle lies behind the middle of the wheels.
    pub(super) cabin: [f32; 2],
    pub(super) centre_height: f32,
    /// Share of the weight on the front wheels.
    pub(super) front_weight: f32,
    pub(super) drag_area: f32,

    pub(super) wheelbase: f32,
    pub(super) track: f32,
    pub(super) radius: f32,
    pub(super) wheel_inertia: f32,
    /// Sideways over forward when the wheels are turned fully.
    pub(super) steer_limit: f32,
    /// How much of that the wheels turn in one second.
    pub(super) steer_speed: f32,

    /// Bounces per second of the body over the front and the rear wheels.
    pub(super) spring: [f32; 2],
    pub(super) damping: f32,
    /// How far a wheel can rise above its resting place.
    pub(super) travel: f32,
    /// Stiffness against leaning, as a share of the springs.
    pub(super) roll_bar: f32,

    pub(super) torque: Vec<[f32; 2]>,
    pub(super) idle: f32,
    pub(super) limit: f32,
    pub(super) launch: f32,
    pub(super) engine_inertia: f32,
    pub(super) engine_drag: f32,

    pub(super) gears: Vec<f32>,
    pub(super) reverse: f32,
    pub(super) efficiency: f32,
    pub(super) shift_seconds: f32,
    /// Engine speed for changing up and down, with the pedal barely touched and fully down.
    pub(super) shift_up: [f32; 2],
    pub(super) shift_down: [f32; 2],
    /// Share of the engine's force on the front wheels: 1, 0, or something between.
    pub(super) front_drive: f32,

    pub(super) brake_force: f32,
    pub(super) front_brake: f32,
    pub(super) handbrake_force: f32,

    pub(super) grip: f32,
    /// Slip at which the tyre holds best, along and across the wheel.
    pub(super) best_slip: [f32; 2],
    /// Grip that is left when the tyre slides.
    pub(super) slide: f32,
    /// Share of the grip lost when a wheel carries twice its usual weight.
    pub(super) load_loss: f32,

    pub(super) tank: f32,
    pub(super) fuel_idle: f32,
    pub(super) fuel_per_kwh: f32,

    /// Change of speed in a crash that does nothing, and one that ruins the car. In m/s.
    pub(super) harmless_crash: f32,
    pub(super) ruinous_crash: f32,
}

const MAX_GEARS: usize = 10;
const MAX_TORQUE_POINTS: usize = 16;

impl CarSpec {
    /// Collects the numbers through `number`, which finds one by its path in the JSON file,
    /// for example `engine.idle` or `gearbox.gears.0`. Everything outside of a sane range is
    /// refused, because the physics divides by many of these numbers.
    pub fn read(number: &dyn Fn(&str) -> Option<f32>) -> Result<Self, CarError> {
        let get = |path: &str, low: f32, high: f32| match number(path) {
            Some(value) if (low..=high).contains(&value) => Ok(value),
            _ => Err(CarError(path.to_owned())),
        };
        let pair = |path: &str, low: f32, high: f32| {
            Ok([
                get(&format!("{path}.0"), low, high)?,
                get(&format!("{path}.1"), low, high)?,
            ])
        };
        let limit = get("engine.limit", 1000.0, 20_000.0)?;

        let mut torque: Vec<[f32; 2]> = Vec::new();
        while torque.len() < MAX_TORQUE_POINTS
            && number(&format!("engine.torque.{}.0", torque.len())).is_some()
        {
            let lowest = torque.last().map_or(0.0, |point| point[0] + 1.0);
            let path = format!("engine.torque.{}", torque.len());
            torque.push([
                get(&format!("{path}.0"), lowest, 20_000.0)?,
                get(&format!("{path}.1"), 0.0, 3000.0)?,
            ]);
        }
        if torque.is_empty() {
            return Err(CarError("engine.torque".to_owned()));
        }

        let last = get("gearbox.final", 0.5, 10.0)?;
        let mut gears: Vec<f32> = Vec::new();
        while gears.len() < MAX_GEARS && number(&format!("gearbox.gears.{}", gears.len())).is_some()
        {
            let highest = gears.last().map_or(20.0, |above| above / last);
            gears.push(get(&format!("gearbox.gears.{}", gears.len()), 0.2, highest)? * last);
        }
        if gears.is_empty() {
            return Err(CarError("gearbox.gears".to_owned()));
        }

        let harmless_crash = get("damage.harmless", 0.5, 50.0)?;
        Ok(Self {
            mass: get("body.mass", 300.0, 20_000.0)?,
            width: get("body.width", 1.0, 3.0)?,
            height: get("body.height", 0.8, 4.0)?,
            length: get("body.length", 2.0, 14.0)?,
            front_overhang: get("body.front_overhang", 0.2, 4.0)?,
            clearance: get("body.clearance", 0.05, 0.6)?,
            waist: get("body.waist", 0.5, 2.5)?,
            cabin: [
                get("body.cabin_length", 0.5, 13.0)?,
                get("body.cabin_behind", -5.0, 5.0)?,
            ],
            centre_height: get("body.centre_height", 0.2, 2.0)?,
            front_weight: get("body.front_weight", 0.25, 0.75)?,
            drag_area: get("body.drag_area", 0.1, 10.0)?,

            wheelbase: get("wheels.base", 1.5, 8.0)?,
            track: get("wheels.track", 0.9, 2.6)?,
            radius: get("wheels.radius", 0.2, 0.7)?,
            wheel_inertia: get("wheels.inertia", 0.2, 30.0)?,
            steer_limit: ComplexField::tan(get("steering.angle", 10.0, 50.0)? * PI / 180.0),
            steer_speed: 1.0 / get("steering.seconds", 0.05, 3.0)?,

            spring: pair("suspension.frequency", 0.8, 4.0)?,
            damping: get("suspension.damping", 0.1, 1.5)?,
            travel: get("suspension.travel", 0.03, 0.4)?,
            roll_bar: get("suspension.roll_bar", 0.0, 3.0)?,

            torque,
            idle: get("engine.idle", 300.0, limit)?,
            limit,
            launch: get("engine.launch", 300.0, limit)?,
            engine_inertia: get("engine.inertia", 0.02, 5.0)?,
            engine_drag: get("engine.drag", 0.0, 500.0)?,

            gears,
            reverse: get("gearbox.reverse", 0.5, 20.0)? * last,
            efficiency: get("gearbox.efficiency", 0.3, 1.0)?,
            shift_seconds: get("gearbox.shift_seconds", 0.02, 2.0)?,
            shift_up: pair("gearbox.shift_up", 500.0, limit)?,
            shift_down: pair("gearbox.shift_down", 300.0, limit)?,
            front_drive: get("gearbox.front_drive", 0.0, 1.0)?,

            brake_force: get("brakes.force", 1000.0, 300_000.0)?,
            front_brake: get("brakes.front", 0.3, 0.9)?,
            handbrake_force: get("brakes.handbrake", 500.0, 100_000.0)?,

            grip: get("tyres.grip", 0.3, 2.0)?,
            best_slip: [
                get("tyres.best_slip", 0.03, 0.4)?,
                ComplexField::tan(get("tyres.best_angle", 2.0, 20.0)? * PI / 180.0),
            ],
            slide: get("tyres.slide", 0.3, 1.0)?,
            load_loss: get("tyres.load_loss", 0.0, 0.5)?,

            tank: get("fuel.tank", 1.0, 1000.0)?,
            fuel_idle: get("fuel.idle_per_hour", 0.0, 20.0)?,
            fuel_per_kwh: get("fuel.per_kwh", 0.0, 3.0)?,

            harmless_crash,
            ruinous_crash: get("damage.ruinous", harmless_crash + 1.0, 200.0)?,
        })
    }

    /// Torque in newton metres with the pedal fully down.
    pub(super) fn torque_at(&self, rpm: f32) -> f32 {
        let [first, last] = [self.torque[0], self.torque[self.torque.len() - 1]];
        if rpm <= first[0] {
            return first[1];
        }
        for pair in self.torque.windows(2) {
            let ([low, from], [high, to]) = (pair[0], pair[1]);
            if rpm <= high {
                return from + (to - from) * (rpm - low) / (high - low);
            }
        }
        last[1]
    }
}
