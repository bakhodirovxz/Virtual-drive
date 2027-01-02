//! Somebody on foot: kerbs, walls, slopes, and getting in and out of cars.

mod common;

use common::*;
use rand_chacha::ChaCha8Rng;
use rand_chacha::rand_core::{Rng, SeedableRng};
use sim::{CarId, Controls, FLOATS_PER_WALKER, Input, Stride, Surface, WalkerId, World};
use std::f32::consts::PI;

const FLAT: fn(f32, f32) -> f32 = |_, _| 0.0;
const MIDDLE: f32 = SIZE / 2.0;
const NORTH: Stride = Stride {
    towards: [0.0, -1.0],
    run: false,
    jump: false,
};
const EAST: Stride = Stride {
    towards: [1.0, 0.0],
    ..NORTH
};
const STAND: Stride = Stride {
    towards: [0.0; 2],
    ..NORTH
};

#[derive(Clone, Copy, Debug)]
struct Person {
    /// East, up and south of the middle of the tile.
    at: [f32; 3],
    yaw: f32,
    speed: f32,
    grounded: bool,
    car: f32,
    near: f32,
}

fn look(world: &World) -> Person {
    let mut out = Vec::new();
    world.write_walkers(&mut out);
    assert_eq!(out.len(), FLOATS_PER_WALKER);
    assert!(out.iter().all(|v| v.is_finite()), "{out:?}");
    Person {
        at: [out[0] - MIDDLE, out[1], out[2] + MIDDLE],
        yaw: out[3],
        speed: apart([out[4], 0.0, out[6]], [0.0; 3]),
        grounded: out[7] == 1.0,
        car: out[8],
        near: out[9],
    }
}

fn walk(world: &mut World, id: WalkerId, stride: Stride, seconds: f32) -> Person {
    world.set_stride(id, stride);
    for _ in 0..(seconds * 60.0) as u32 {
        world.step(Input::default());
    }
    look(world)
}

fn on_foot(file: &[u8], [x, y, z]: [f32; 3]) -> (World, WalkerId) {
    let ground = [Surface::ROAD; 3].to_vec();
    let mut world = World::with_map(1, 0, SIZE, ground);
    world
        .add_tile((0, 0), [MIDDLE, 0.0, -MIDDLE], file)
        .expect("a good tile");
    world.step(Input::default());
    let id = world.add_walker(person(), [x + MIDDLE, y, z - MIDDLE], 0.0);
    walk(&mut world, id, STAND, 0.5);
    (world, id)
}

/// A parked car at the middle of the tile, with somebody in it.
fn in_car(file: &[u8], name: &str, yaw: f32) -> (World, CarId, WalkerId) {
    let (mut world, car) = on_tile(file, spec(name), [0.0, 0.05, 0.0], yaw);
    let (sin, cos) = sin_cos(yaw);
    // The driver's door is on the left.
    let beside = [MIDDLE - cos * 1.3, 0.0, -MIDDLE + sin * 1.3];
    let id = world.add_walker(person(), beside, 0.0);
    world.step(Input::default());
    assert_eq!(world.enter_car(id), Some(car), "{:?}", look(&world));
    world.step(Input::default());
    (world, car, id)
}

#[test]
fn walks_runs_and_stops() {
    let (mut world, id) = on_foot(&tile(FLAT, &[]), [3.0, 0.1, 3.0]);
    let start = look(&world);
    assert!(
        start.grounded && start.at[1].abs() < 0.03 && start.speed == 0.0,
        "{start:?}"
    );
    let walked = walk(&mut world, id, NORTH, 2.0);
    assert!((walked.speed - 1.9).abs() < 0.01, "{walked:?}");
    assert!(
        walked.yaw.abs() < 0.01 && walked.at[2] < start.at[2] - 3.5,
        "{walked:?}"
    );
    let ran = walk(&mut world, id, Stride { run: true, ..EAST }, 2.0);
    assert!((ran.speed - 5.4).abs() < 0.01, "{ran:?}");
    assert!((ran.yaw + PI / 2.0).abs() < 0.01, "{ran:?}");
    let stopped = walk(&mut world, id, STAND, 0.5);
    let later = walk(&mut world, id, STAND, 20.0);
    assert_eq!(stopped.speed, 0.0);
    assert!(apart(stopped.at, later.at) < 1e-3 && (stopped.at[1] - later.at[1]).abs() < 1e-3);
}

#[test]
fn climbs_kerbs_and_stairs_but_no_walls() {
    for (height, passes) in [(0.15, true), (0.28, true), (0.6, false), (3.0, false)] {
        for run in [false, true] {
            let file = tile(FLAT, &[([-20.0, 20.0, -60.0, 0.0, height], ROAD)]);
            let (mut world, id) = on_foot(&file, [3.3, 0.1, 4.0]);
            let end = walk(&mut world, id, Stride { run, ..NORTH }, 4.0);
            println!("{height} m, run {run}: {end:?}");
            assert_eq!(end.at[2] < -1.0, passes, "{height} m: {end:?}");
            let level = if passes { height } else { 0.0 };
            assert!((end.at[1] - level).abs() < 0.05, "{height} m: {end:?}");
            // And down again without flying.
            if passes {
                let back = Stride {
                    towards: [0.0, 1.0],
                    run,
                    jump: false,
                };
                let down = walk(&mut world, id, back, 5.0);
                assert!(down.grounded && down.at[1].abs() < 0.03, "{down:?}");
            }
        }
    }
}

#[test]
fn slides_along_a_wall() {
    let file = tile(FLAT, &[([-60.0, 60.0, -60.0, 0.0, 3.0], ROAD)]);
    let (mut world, id) = on_foot(&file, [3.3, 0.1, 1.0]);
    let along = Stride {
        towards: [0.7, -0.7],
        ..NORTH
    };
    let end = walk(&mut world, id, along, 5.0);
    assert!(end.at[0] > 8.0 && end.at[2] > 0.2, "{end:?}");
}

#[test]
fn walks_up_a_hill_and_stands_still_on_it() {
    let file = tile(|_, z| -z * 0.4, &[]); // 22 degrees
    let (mut world, id) = on_foot(&file, [3.0, 0.5, 0.0]);
    let up = walk(&mut world, id, NORTH, 4.0);
    assert!(up.at[1] > 1.8 && up.grounded, "{up:?}");
    let before = walk(&mut world, id, STAND, 0.5);
    let after = walk(&mut world, id, STAND, 10.0);
    assert!(
        apart(before.at, after.at) < 0.02,
        "{before:?} became {after:?}"
    );
    let steep = tile(|_, z| (-z).max(0.0) * 1.5, &[]); // 56 degrees
    let (mut world, id) = on_foot(&steep, [3.0, 0.1, 3.0]);
    let end = walk(&mut world, id, NORTH, 5.0);
    assert!(end.at[1] < 1.5, "{end:?}");
}

#[test]
fn jumps_once_for_each_press() {
    let (mut world, id) = on_foot(&tile(FLAT, &[]), [3.0, 0.1, 3.0]);
    let (mut highest, mut landings) = (0.0f32, 0);
    let mut before = true;
    world.set_stride(
        id,
        Stride {
            jump: true,
            ..NORTH
        },
    );
    for _ in 0..180 {
        world.step(Input::default());
        let now = look(&world);
        highest = highest.max(now.at[1]);
        landings += u32::from(now.grounded && !before);
        before = now.grounded;
    }
    assert!((highest - 0.55).abs() < 0.07, "{highest}");
    assert_eq!(landings, 1);
}

#[test]
fn gets_into_every_car_drives_and_gets_out_on_the_left() {
    for (name, _) in CARS {
        for yaw in [0.0, 1.0, PI / 2.0, 3.0] {
            let (mut world, car, id) = in_car(&tile(FLAT, &[]), name, yaw);
            drive(&mut world, car, GAS, 3.0);
            assert!(!world.leave_car(id), "{name} is moving");
            assert_eq!(look(&world).car, car as f32);
            let end = drive(&mut world, car, BRAKE, 2.0);
            drive(&mut world, car, ROLL, 2.0);
            assert!(world.leave_car(id), "{name} at {yaw}: {end:?}");
            let out = walk(&mut world, id, STAND, 0.2);
            let at = see(&world, car);
            let (sin, cos) = sin_cos(at.yaw);
            let [dx, dz] = [out.at[0] + MIDDLE - at.at[0], out.at[2] - MIDDLE - at.at[2]];
            let right = dx * cos - dz * sin;
            assert!(right < -0.9, "{name} at {yaw}: {right} m to the right");
            assert!(out.grounded && out.at[1].abs() < 0.03, "{out:?}");
            assert_eq!(out.near, car as f32, "can get in again");
            // Nobody presses the pedals now.
            let parked = drive(&mut world, car, Controls::PARKED, 1.0);
            assert!(parked.speed.abs() < 0.1);
        }
    }
}

#[test]
fn a_taken_car_is_taken() {
    let (mut world, car, _) = in_car(&tile(FLAT, &[]), "karvon", 0.0);
    let other = world.add_walker(person(), [MIDDLE + 1.3, 0.0, -MIDDLE], 0.0);
    world.step(Input::default());
    assert_eq!(world.enter_car(other), None);
    world.remove_car(car);
    world.step(Input::default());
    let mut out = Vec::new();
    world.write_walkers(&mut out);
    assert_eq!(out[8], -1.0, "the car has gone, so they stand");
}

/// Walls and kerbs close round the car on random sides. Whoever gets out stands in free air.
#[test]
fn never_gets_out_into_a_wall() {
    let mut rng = ChaCha8Rng::seed_from_u64(7);
    let mut random = move |low: f32, high: f32| {
        low + (high - low) * (rng.next_u32() >> 8) as f32 / (1u32 << 24) as f32
    };
    let (mut out, mut stuck) = (0, 0);
    for round in 0..120 {
        let (name, _) = CARS[round % 3];
        let (nose, tail) = [(1.91, 1.69), (2.2, 2.35), (1.7, 1.9)][round % 3];
        let mut blocks: Vec<Block> = Vec::new();
        // West, east, north, south of the car, which looks north.
        for side in 0..4 {
            let away = random(0.02, 0.9);
            let high = if random(0.0, 1.0) < 0.25 { 0.15 } else { 2.5 };
            let thick = random(0.1, 3.0);
            let x = 0.9 + away;
            blocks.push((
                match side {
                    0 => [-x - thick, -x, -6.0, 6.0, high],
                    1 => [x, x + thick, -6.0, 6.0, high],
                    2 => [-6.0, 6.0, -nose - away - thick, -nose - away, high],
                    _ => [-6.0, 6.0, tail + away, tail + away + thick, high],
                },
                ROAD,
            ));
        }
        let file = tile(FLAT, &blocks);
        let (mut world, car) = on_tile(&file, spec(name), [0.0, 0.05, 0.0], 0.0);
        let id = world.add_walker(person(), [MIDDLE, 3.0, -MIDDLE], 0.0);
        // On the roof, to be within reach whatever the walls do.
        for _ in 0..60 {
            world.step(Input::default());
        }
        assert_eq!(world.enter_car(id), Some(car), "{name}: {:?}", look(&world));
        world.step(Input::default());
        if !world.leave_car(id) {
            stuck += 1;
            assert_eq!(look(&world).car, car as f32, "still in the car");
            continue;
        }
        out += 1;
        let [x, _, z] = look(&world).at;
        for ([west, east, north, south, top], _) in &blocks {
            let (dx, dz) = (
                (west - x).max(x - east).max(0.0),
                (north - z).max(z - south).max(0.0),
            );
            let gap = apart([dx, 0.0, dz], [0.0; 3]);
            // One foot may be over a kerb.
            assert!(
                *top < 0.2 || gap > 0.27,
                "round {round}: {gap} m from a wall"
            );
        }
        // No wall between them and the car.
        let clear = world.clear_way([MIDDLE, 0.8, -MIDDLE], [x + MIDDLE, 0.8, z - MIDDLE]);
        assert_eq!(clear, 1.0, "round {round}");
    }
    println!("{out} got out, {stuck} had no room");
    assert!(out > 40 && stuck > 3);
}

/// Anything may arrive from a client.
#[test]
fn random_strides_never_break_the_walker() {
    let mut rng = ChaCha8Rng::seed_from_u64(3);
    let hills = |x: f32, z: f32| sin_cos(x * 0.05).0 * 2.0 + sin_cos(z * 0.07).0 * 2.0;
    let file = tile(
        hills,
        &[
            ([4.0, 9.0, -9.0, 9.0, 4.5], ROAD),
            ([-9.0, -4.0, -9.0, 9.0, 2.2], ROAD),
        ],
    );
    let (mut world, id) = on_foot(&file, [0.0, 4.5, 0.0]);
    for _ in 0..3000 {
        let pick = [f32::NAN, f32::INFINITY, -1e9, -1.0, -0.3, 0.0, 0.3, 1.0];
        let mut any = || pick[rng.next_u32() as usize % pick.len()];
        let towards = [any(), any()];
        let stride = Stride {
            towards,
            run: any() > 0.0,
            jump: any() > 0.0,
        };
        let now = walk(&mut world, id, stride, 0.1);
        assert!(now.speed < 5.5, "{now:?}");
        let ground = world.height_below([now.at[0] + MIDDLE, now.at[1] + 0.5, now.at[2] - MIDDLE]);
        assert!(ground.is_some(), "fell through: {now:?}");
    }
}
