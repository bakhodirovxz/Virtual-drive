//! Cars on slopes, kerbs, grass and seams, and with a driver who does anything.

mod common;

use common::*;
use rand_chacha::ChaCha8Rng;
use rand_chacha::rand_core::{Rng, SeedableRng};
use sim::{Controls, Input, Weather, World};

const FLAT: fn(f32, f32) -> f32 = |_, _| 0.0;

#[test]
fn a_parked_car_stays_on_a_slope() {
    // One metre up for every eight to the north, steeper than any street of the town.
    let file = tile(|_, z| -z / 8.0, &[]);
    for (name, _) in CARS {
        for yaw in [0.0, 1.57, std::f32::consts::PI] {
            let (mut world, id) = on_tile(&file, spec(name), [3.0, 0.05, 0.0], yaw);
            let before = see(&world, id);
            let after = drive(&mut world, id, Controls::PARKED, 30.0);
            let crept = apart(before.at, after.at);
            assert!(crept < 0.02, "{name} at {yaw} crept {crept} m");
            // A driver who touches no pedal stays as well.
            let waiting = drive(&mut world, id, ROLL, 30.0);
            let crept = apart(after.at, waiting.at);
            assert!(crept < 0.05, "{name} at {yaw} rolled {crept} m");
        }
    }
}

#[test]
fn every_car_climbs_the_slope() {
    let file = tile(|_, z| -z / 8.0, &[]);
    for (name, _) in CARS {
        let (mut world, id) = on_tile(&file, spec(name), [3.0, 0.05, 0.0], 0.0);
        let end = drive(&mut world, id, GAS, 8.0);
        println!("{name} uphill: {} m/s", end.speed);
        assert!(end.speed > 8.0 && end.at[1] > 4.0, "{name}: {end:?}");
    }
}

#[test]
fn wheels_do_not_fall_through_the_lines_of_the_ground() {
    // North along x = 0, where both left wheels could run exactly on a grid line.
    for left_wheel in [-0.7, 0.7] {
        let file = tile(FLAT, &[]);
        let (mut world, id) = on_tile(&file, spec("chaqmoq"), [-left_wheel, 0.0, 100.0], 0.0);
        for _ in 0..60 * 8 {
            let now = drive(&mut world, id, GAS, 1.0 / 59.0);
            assert!(now.surfaces.iter().all(|&s| s >= 0.0), "{now:?}");
            assert!(now.heights.iter().all(|h| h.abs() < 0.08), "{now:?}");
        }
    }
}

#[test]
fn a_kerb_can_be_climbed_and_shakes_the_car() {
    let kerb = 0.15;
    let file = tile(FLAT, &[([-50.0, 50.0, -100.0, -6.0, kerb], ROAD)]);
    for (name, _) in CARS {
        for speed in [2.0, 6.0, 14.0] {
            let (mut world, id) = on_tile(&file, spec(name), [0.0, 0.0, speed * 6.0], 0.0);
            let (mut highest, mut lowest_speed) = (0.0f32, f32::MAX);
            let mut end = see(&world, id);
            for _ in 0..60 * 25 {
                let throttle = f32::from(end.speed < speed) * 0.5;
                end = drive(&mut world, id, Controls { throttle, ..GAS }, 1.0 / 59.0);
                highest = highest.max(end.at[1]);
                if end.at[2] + SIZE / 2.0 < -3.0 {
                    lowest_speed = lowest_speed.min(end.speed);
                }
                if end.at[2] + SIZE / 2.0 < -60.0 {
                    break;
                }
            }
            println!(
                "{name} at {speed} m/s: up to {highest:.2} m, never below {lowest_speed:.1} m/s"
            );
            assert!(
                end.at[2] + SIZE / 2.0 < -15.0,
                "{name} is stuck at {speed} m/s: {end:?}"
            );
            assert!((end.at[1] - kerb).abs() < 0.05, "{name}: {end:?}");
            assert!(highest < kerb + 0.35, "{name} jumped {highest} m");
            assert!(end.upright > 0.99, "{name}: {end:?}");
            assert!(end.damage < 0.05, "{name}: {end:?}");
        }
    }
}

#[test]
fn grass_slows_the_car_and_the_road_beside_it_does_not() {
    let road = ([-50.0, 50.0, -200.0, 200.0, 0.1], ROAD);
    let green = ([-50.0, 50.0, -200.0, 200.0, 0.1], GRASS);
    let speeds = [road, green].map(|block| {
        let file = tile(FLAT, &[block]);
        let (mut world, id) = on_tile(&file, spec("zumrad"), [0.0, 0.12, 150.0], 0.0);
        let end = drive(&mut world, id, GAS, 10.0);
        assert_eq!(end.surfaces, [f32::from(block.1); 4]);
        end.speed
    });
    println!("after 10 s: {speeds:?}");
    assert!(speeds[0] > speeds[1] * 1.15, "{speeds:?}");
}

#[test]
fn walls_and_ground_block_the_view_but_cars_do_not() {
    let file = tile(FLAT, &[([-50.0, 50.0, -60.0, -55.0, 3.0], GRASS)]);
    let (world, _) = on_tile(&file, spec("karvon"), [0.0, 0.0, 0.0], 0.0);
    let [x, z] = [SIZE / 2.0, -SIZE / 2.0];
    let clear = |to: [f32; 3]| world.clear_way([x, 1.0, z + 10.0], to);
    assert_eq!(clear([x, 1.0, z - 40.0]), 1.0);
    assert!((clear([x, 1.0, z - 120.0]) - 0.5).abs() < 0.01);
    assert!((clear([x + 3.0, -1.0, z + 10.0]) - 0.5).abs() < 0.01);
}

#[test]
fn a_wall_stops_every_car() {
    let file = tile(FLAT, &[([-50.0, 50.0, -60.0, -55.0, 3.0], GRASS)]);
    for (name, _) in CARS {
        let (mut world, id) = on_tile(&file, spec(name), [0.0, 0.0, 200.0], 0.0);
        let end = drive(&mut world, id, GAS, 25.0);
        println!("{name} against the wall: damage {}", end.damage);
        assert!(
            end.at[2] + SIZE / 2.0 > -55.0,
            "{name} went through: {end:?}"
        );
        assert!(end.damage > 0.3, "{name}: {end:?}");
    }
}

fn unit(rng: &mut ChaCha8Rng) -> f32 {
    (rng.next_u32() >> 8) as f32 / (1u32 << 24) as f32
}

/// Presses anything for half a minute on rough ground with kerbs and a wall.
fn wild_ride(seed: u64, seconds: u32) -> (World, f32) {
    let hills = |x: f32, z: f32| sin_cos(x / 25.0).0 * 2.0 + sin_cos(z / 18.0).1 * 1.5;
    let file = tile(
        hills,
        &[
            ([-40.0, 40.0, -30.0, 30.0, 4.0], ROAD),
            ([60.0, 90.0, -80.0, 80.0, 4.5], GRASS),
        ],
    );
    let mut rng = ChaCha8Rng::seed_from_u64(seed);
    let name = CARS[seed as usize % CARS.len()].0;
    let (mut world, id) = on_tile(&file, spec(name), [0.0, 4.1, 0.0], unit(&mut rng) * 6.0);
    let mut fastest: f32 = 0.0;
    for step in 0..seconds * 60 {
        if step % 20 == 0 {
            let mut pedal = || (unit(&mut rng) * 2.0 - 0.6).clamp(0.0, 1.0);
            let throttle = pedal().max(pedal());
            let brake = if unit(&mut rng) < 0.25 { 1.0 } else { 0.0 };
            let hand = if unit(&mut rng) < 0.1 { 1.0 } else { 0.0 };
            let odd = [f32::NAN, f32::INFINITY, -1e30];
            world.set_controls(
                id,
                Controls {
                    steer: unit(&mut rng) * 3.0 - 1.5,
                    throttle: if step % 300 == 0 {
                        odd[step as usize % 3]
                    } else {
                        throttle
                    },
                    brake,
                    handbrake: hand,
                    abs: unit(&mut rng) < 0.5,
                    stability: unit(&mut rng) < 0.5,
                },
            );
            let weathers = [Weather::Dry, Weather::Wet, Weather::Snow];
            world.set_weather(weathers[(rng.next_u32() % 3) as usize]);
        }
        let before = see(&world, id);
        world.step(Input::default());
        let after = see(&world, id);
        let moved = apart(before.at, after.at) * 60.0;
        let rise = (after.at[1] - before.at[1]).abs() * 60.0;
        assert!(
            moved < 60.0 && rise < 30.0,
            "seed {seed}, step {step}: {after:?}"
        );
        fastest = fastest.max(moved);
    }
    (world, fastest)
}

#[test]
fn a_wild_driver_never_gets_endless_speed() {
    let fastest = (0..60).map(|seed| wild_ride(seed, 30).1);
    let fastest = fastest.fold(0.0, f32::max);
    println!("fastest: {fastest} m/s");
    assert!(fastest > 8.0, "the cars hardly moved: {fastest} m/s");
}

#[test]
fn the_same_ride_gives_the_same_state() {
    for seed in 0..3 {
        let hash = || wild_ride(seed, 20).0.state_hash();
        assert_eq!(hash(), hash());
    }
}

#[test]
fn a_car_waits_until_its_ground_arrives_and_can_leave() {
    let mut world = World::with_map(1, 0, SIZE, vec![sim::Surface::ROAD; 3]);
    let id = world.add_car(spec("karvon"), [250.0, 0.2, -250.0], 0.0);
    let before = drive(&mut world, id, GAS, 3.0);
    assert_eq!(before.at, [250.0, 0.2, -250.0]);
    world
        .add_tile((0, 0), [250.0, 0.0, -250.0], &tile(FLAT, &[]))
        .unwrap();
    assert!(drive(&mut world, id, GAS, 3.0).speed > 5.0);

    let second = world.add_car(spec("zumrad"), [300.0, 0.0, -250.0], 0.0);
    assert_ne!(id, second);
    world.remove_car(id);
    world.set_controls(id, GAS); // nobody there any more
    world.step(Input::default());
    let mut out = Vec::new();
    world.write_cars(&mut out);
    assert_eq!(out.len(), sim::FLOATS_PER_CAR);
    assert!((out[0] - 300.0).abs() < 0.1);
}

#[test]
fn full_steering_at_speed_does_not_tip_a_car_over() {
    for (name, _) in CARS {
        for (stability, brake) in [(true, 0.0), (false, 0.0), (false, 1.0)] {
            let (mut world, id) = on_road(spec(name));
            let mut now = see(&world, id);
            while now.speed < 22.0 {
                now = drive(&mut world, id, GAS, 0.1);
            }
            let mut lowest: f32 = 1.0;
            for turn in 0..6 {
                let sharp = Controls {
                    steer: if turn % 2 == 0 { 1.0 } else { -1.0 },
                    throttle: 0.0,
                    brake,
                    stability,
                    ..GAS
                };
                for _ in 0..30 {
                    now = drive(&mut world, id, sharp, 1.0 / 59.0);
                    lowest = lowest.min(now.upright);
                }
            }
            println!("{name}, stability {stability}, brake {brake}: leans to {lowest:.3}");
            assert!(lowest > 0.9, "{name} tips over: {now:?}");
        }
    }
}
