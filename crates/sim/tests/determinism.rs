//! Compares the native build with the hashes in `determinism.json`. The WASM build is
//! compared with the same file in `crates/sim-wasm/js/index.test.ts`, so both must agree.
//!
//! If a change to the simulation is meant to alter the result, copy the printed hashes
//! into `determinism.json` and say so in the pull request.

mod common;

use common::{CARS, person, spec};
use serde::Deserialize;
use sim::{Controls, Input, Stride, Weather, World};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Script {
    bodies: u32,
    push_every: u32,
    pushes: Vec<[f32; 3]>,
    cases: Vec<Case>,
    drive: Drive,
    walk: Walk,
}

/// Somebody who walks among boxes, and gets into a car and out again whenever it works.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Walk {
    boxes: u32,
    strides_every: u32,
    strides: Vec<[f32; 4]>,
    door_every: u32,
    cases: Vec<DriveCase>,
}

/// The three cars among boxes, all with the same driver.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Drive {
    seed: u32,
    boxes: u32,
    controls_every: u32,
    controls: Vec<[f32; 4]>,
    cases: Vec<DriveCase>,
}

#[derive(Deserialize)]
struct DriveCase {
    steps: u32,
    hash: String,
}

#[derive(Deserialize)]
struct Case {
    seed: u32,
    steps: u32,
    hash: String,
}

fn script() -> Script {
    serde_json::from_str(include_str!("determinism.json")).expect("determinism.json is valid")
}

impl Script {
    fn input(&self, step: u32) -> Input {
        if !step.is_multiple_of(self.push_every) {
            return Input::default();
        }
        let index = (step / self.push_every) as usize % self.pushes.len();
        Input {
            push: self.pushes[index],
        }
    }
}

#[test]
fn hashes_match_the_stored_values() {
    let script = script();
    let mut actual = Vec::new();
    for case in &script.cases {
        let mut world = World::new(case.seed, script.bodies);
        for step in 0..case.steps {
            world.step(script.input(step));
        }
        actual.push(format!("{:016x}", world.state_hash()));
    }
    let expected: Vec<_> = script.cases.iter().map(|c| c.hash.clone()).collect();
    assert_eq!(actual, expected);
}

/// Boxes that fell asleep would make the hash test pass without testing anything.
#[test]
fn boxes_keep_moving_until_the_last_step() {
    let script = script();
    let mut world = World::new(1, script.bodies);
    let (mut before, mut after) = (Vec::new(), Vec::new());
    for step in 0..10_000 {
        if step == 9_970 {
            world.write_transforms(&mut before);
        }
        world.step(script.input(step));
    }
    world.write_transforms(&mut after);
    let moved = before
        .chunks(sim::FLOATS_PER_BODY)
        .zip(after.chunks(sim::FLOATS_PER_BODY))
        .filter(|(a, b)| a != b)
        .count();
    assert!(moved > 90, "only {moved} boxes moved");
    assert!(after.iter().all(|v| v.is_finite()));
    assert!(
        after.chunks(sim::FLOATS_PER_BODY).all(|b| b[1] > 0.0),
        "a box fell through the floor"
    );
}

#[test]
fn cars_match_the_stored_values() {
    let Drive {
        seed,
        boxes,
        controls_every,
        controls,
        cases,
    } = script().drive;
    let mut actual = Vec::new();
    for case in &cases {
        let mut world = World::new(seed, boxes);
        world.set_weather(Weather::Wet);
        let cars: Vec<_> = (0u8..)
            .zip(CARS)
            .map(|(i, (name, _))| {
                let i = f32::from(i);
                world.add_car(spec(name), [i * 4.0 - 4.0, 0.0, 12.0], i * 0.1)
            })
            .collect();
        for step in 0..case.steps {
            let index = (step / controls_every) as usize % controls.len();
            let [steer, throttle, brake, handbrake] = controls[index];
            for &car in &cars {
                let assist = car != 1; // one of them drives without help
                world.set_controls(
                    car,
                    Controls {
                        steer,
                        throttle,
                        brake,
                        handbrake,
                        abs: assist,
                        stability: assist,
                    },
                );
            }
            world.step(Input::default());
        }
        actual.push(format!("{:016x}", world.state_hash()));
    }
    let expected: Vec<_> = cases.iter().map(|c| c.hash.clone()).collect();
    assert_eq!(actual, expected);
}

#[test]
fn a_walker_matches_the_stored_values() {
    let script = script().walk;
    let mut actual = Vec::new();
    for case in &script.cases {
        let mut world = World::new(3, script.boxes);
        world.add_car(spec("zumrad"), [2.0, 0.0, 2.0], 0.5);
        let walker = world.add_walker(person(), [4.0, 0.0, 2.0], 0.0);
        let mut rides = 0;
        for step in 0..case.steps {
            let index = (step / script.strides_every) as usize % script.strides.len();
            let [x, z, run, jump] = script.strides[index];
            let stride = Stride {
                towards: [x, z],
                run: run > 0.0,
                jump: jump > 0.0,
            };
            world.set_stride(walker, stride);
            if step % script.door_every == 20 && !world.leave_car(walker) {
                rides += u32::from(world.enter_car(walker).is_some());
            }
            world.step(Input::default());
        }
        assert!(rides > 0, "never got into the car");
        actual.push(format!("{:016x}", world.state_hash()));
    }
    let expected: Vec<_> = script.cases.iter().map(|c| c.hash.clone()).collect();
    assert_eq!(actual, expected);
}
