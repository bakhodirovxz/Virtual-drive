//! Compares the native build with the hashes in `determinism.json`. The WASM build is
//! compared with the same file in `crates/sim-wasm/js/index.test.ts`, so both must agree.
//!
//! If a change to the simulation is meant to alter the result, copy the printed hashes
//! into `determinism.json` and say so in the pull request.

use serde::Deserialize;
use sim::{Input, World};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Script {
    bodies: u32,
    push_every: u32,
    pushes: Vec<[f32; 3]>,
    cases: Vec<Case>,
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
