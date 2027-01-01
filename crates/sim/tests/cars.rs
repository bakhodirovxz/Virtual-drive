//! What the cars do on a flat road, measured and compared with their own files.

mod common;

use common::*;
use sim::{Controls, Input, Weather, World};

const KMH: f32 = 1.0 / 3.6;

fn within(name: &str, what: &str, value: f32) {
    let json = json(name);
    let range = &json["expected"][what];
    let [low, high] = [0, 1].map(|i| range[i].as_f64().expect("a range") as f32);
    println!("{name} {what}: {value:.2}, allowed {low} to {high}");
    assert!(
        (low..=high).contains(&value),
        "{name} {what}: {value} is not within {low} to {high}"
    );
}

/// Drives on until `done`, and returns the seconds that took.
fn until(world: &mut World, id: u32, longest: u32, done: impl Fn(&Seen) -> bool) -> f32 {
    for step in 0..longest * 60 {
        if done(&see(world, id)) {
            return step as f32 / 60.0;
        }
        world.step(Input::default());
    }
    panic!("still not there after {longest} s: {:?}", see(world, id));
}

/// A car at this speed with the gas pedal up, on a straight road.
fn at_speed(name: &str, speed: f32) -> (World, u32) {
    let (mut world, id) = on_road(spec(name));
    world.set_controls(id, GAS);
    until(&mut world, id, 60, |car| car.speed > speed);
    world.set_controls(id, ROLL);
    (world, id)
}

#[test]
fn speeding_up_and_top_speed_match_the_files() {
    for (name, _) in CARS {
        let (mut world, id) = on_road(spec(name));
        world.set_controls(id, GAS);
        let time = until(&mut world, id, 60, |car| car.speed > 100.0 * KMH);
        within(name, "zero_to_100", time);
        let end = drive(&mut world, id, GAS, 120.0);
        within(name, "top_speed", end.speed / KMH);
        assert!(
            end.at[0].abs() < 3.0,
            "{name} does not drive straight: {end:?}"
        );
        assert!(
            end.fuel < see_new(name).fuel - 0.1,
            "{name} drives without fuel"
        );
    }
}

fn see_new(name: &str) -> Seen {
    let (world, id) = on_road(spec(name));
    see(&world, id)
}

#[test]
fn braking_distance_matches_the_files() {
    for (name, _) in CARS {
        let (mut world, id) = at_speed(name, 100.0 * KMH);
        let start = see(&world, id);
        world.set_controls(id, BRAKE);
        until(&mut world, id, 20, |car| car.speed < 0.1);
        let end = see(&world, id);
        within(name, "stop_from_100", apart(start.at, end.at));
        assert!(end.at[0].abs() < 1.0, "{name} swerves: {end:?}");
    }
}

#[test]
fn turning_circle_matches_the_files() {
    for (name, _) in CARS {
        for side in [-1.0, 1.0] {
            let (mut world, id) = on_road(spec(name));
            let crawl = Controls {
                steer: side,
                throttle: 0.12,
                ..GAS
            };
            drive(&mut world, id, crawl, 3.0);
            // Slow enough that the tyres hardly slide.
            let slow = Controls {
                throttle: 0.0,
                ..crawl
            };
            until_slow(&mut world, id, slow);
            let (mut low, mut high) = ([f32::MAX; 2], [f32::MIN; 2]);
            let outer = if side > 0.0 { -1.0 } else { 1.0 };
            let json = json(name);
            let half = |key: &str| json["wheels"][key].as_f64().unwrap() as f32 / 2.0;
            for _ in 0..60 * 40 {
                let now = see(&world, id);
                let throttle = if now.speed < 2.0 { 0.15 } else { 0.0 };
                drive(&mut world, id, Controls { throttle, ..crawl }, 1.0 / 59.0);
                let (sin, cos) = sin_cos(-now.yaw);
                // The outer front wheel, in the car and then in the world.
                let (x, z) = (outer * half("track"), -half("base"));
                let place = [now.at[0] + x * cos - z * sin, now.at[2] + x * sin + z * cos];
                for a in 0..2 {
                    low[a] = low[a].min(place[a]);
                    high[a] = high[a].max(place[a]);
                }
            }
            within(name, "turning_circle", high[0] - low[0]);
            within(name, "turning_circle", high[1] - low[1]);
            let yaw = see(&world, id);
            assert!(yaw.upright > 0.99, "{name}: {yaw:?}");
        }
    }
}

fn until_slow(world: &mut World, id: u32, controls: Controls) {
    world.set_controls(id, controls);
    until(world, id, 20, |car| car.speed < 2.0);
}

#[test]
fn wet_and_snowy_roads_are_slippery() {
    for (name, _) in CARS {
        let stop = [Weather::Dry, Weather::Wet, Weather::Snow].map(|weather| {
            let (mut world, id) = at_speed(name, 60.0 * KMH);
            world.set_weather(weather);
            let start = see(&world, id);
            world.set_controls(id, BRAKE);
            until(&mut world, id, 40, |car| car.speed < 0.1);
            apart(start.at, see(&world, id).at)
        });
        println!("{name} from 60 km/h: {stop:.1?}");
        assert!(
            stop[1] > stop[0] * 1.25 && stop[2] > stop[1] * 1.8,
            "{stop:?}"
        );
    }
}

#[test]
fn abs_keeps_the_steering_alive() {
    let sideways = [true, false].map(|abs| {
        let (mut world, id) = at_speed("chaqmoq", 80.0 * KMH);
        let dodge = Controls {
            steer: 0.3,
            abs,
            stability: false,
            ..BRAKE
        };
        drive(&mut world, id, dodge, 1.5).at[0]
    });
    println!("to the side: {sideways:?}");
    assert!(
        sideways[0] > 3.0 && sideways[0] > sideways[1] * 2.0,
        "{sideways:?}"
    );
}

#[test]
fn stability_assist_stops_a_spin() {
    // Rear-wheel drive, a wet bend, and too much gas.
    let most_slip = [true, false].map(|stability| {
        let (mut world, id) = at_speed("karvon", 50.0 * KMH);
        world.set_weather(Weather::Wet);
        let bend = Controls {
            steer: 0.35,
            stability,
            ..GAS
        };
        let mut most: f32 = 0.0;
        for _ in 0..60 * 4 {
            let before = see(&world, id);
            let now = drive(&mut world, id, bend, 1.0 / 59.0);
            let [x, z] = [now.at[0] - before.at[0], now.at[2] - before.at[2]];
            // Angle between where the nose points and where the car goes.
            let (sin, cos) = sin_cos(now.yaw);
            let ahead = -x * sin - z * cos;
            let aside = x * cos - z * sin;
            most = most.max(aside.abs() / ahead.max(1e-3));
        }
        most
    });
    println!("largest drift: {most_slip:?}");
    assert!(most_slip[0] < 0.35, "{most_slip:?}");
    assert!(most_slip[1] > most_slip[0] * 2.0, "{most_slip:?}");
}

#[test]
fn a_held_brake_turns_into_reverse_and_the_gas_ends_it() {
    let (mut world, id) = at_speed("chaqmoq", 30.0 * KMH);
    let stopped_at = {
        world.set_controls(id, BRAKE);
        until(&mut world, id, 10, |car| car.speed < 0.1);
        see(&world, id).at
    };
    let back = drive(&mut world, id, BRAKE, 2.5);
    assert_eq!(back.gear, -1.0);
    assert!(
        back.speed < -3.0 && back.at[2] > stopped_at[2] + 2.0,
        "{back:?}"
    );
    let onward = drive(&mut world, id, GAS, 4.0);
    assert!(onward.gear > 0.0 && onward.speed > 3.0, "{onward:?}");
}

#[test]
fn a_parked_car_sleeps_and_wakes_up() {
    for (name, _) in CARS {
        let (mut world, id) = on_road(spec(name));
        let early = drive(&mut world, id, Controls::PARKED, 5.0);
        let hash = world.state_hash();
        let late = drive(&mut world, id, Controls::PARKED, 60.0);
        assert_eq!(early.at, late.at, "{name} creeps");
        assert_ne!(hash, world.state_hash(), "the clock still runs");
        assert!(early.at[1].abs() < 0.02 && early.upright > 0.9999);
        assert!(
            drive(&mut world, id, GAS, 2.0).speed > 3.0,
            "{name} sleeps on"
        );
    }
}

#[test]
fn a_crash_does_damage_and_a_bump_does_not() {
    let hit = |speed: f32| {
        let mut world = World::new(1, 0);
        let parked = world.add_car(spec("karvon"), [0.0, 0.0, -130.0], 0.0);
        let id = world.add_car(spec("karvon"), [0.0; 3], 0.0);
        drive(&mut world, id, GAS, 0.1);
        for _ in 0..60 * 40 {
            let now = see(&world, id);
            let throttle = f32::from(now.speed < speed);
            drive(&mut world, id, Controls { throttle, ..GAS }, 1.0 / 59.0);
        }
        [see(&world, id), see(&world, parked)]
    };
    let [soft, _] = hit(6.0 * KMH);
    assert_eq!(soft.damage, 0.0);
    let [hard, other] = hit(70.0 * KMH);
    println!("after 70 km/h: {} and {}", hard.damage, other.damage);
    assert!(hard.damage > 0.1 && other.damage > 0.1 && hard.damage < 1.0);
    assert!(other.at[2] < -131.0, "the parked car was not pushed");
}

#[test]
fn an_empty_tank_stops_the_engine() {
    let mut json = json("zumrad");
    json["fuel"]["tank"] = 1.0.into();
    json["fuel"]["per_kwh"] = 3.0.into();
    let (mut world, id) = on_road(read(&json).unwrap());
    let end = drive(&mut world, id, GAS, 180.0);
    assert!(end.fuel == 0.0 && end.speed < 1.0, "{end:?}");
}

#[test]
fn new_numbers_change_a_car_that_is_already_there() {
    let speeds = [0.5, 1.0].map(|share| {
        let (mut world, id) = on_road(spec("chaqmoq"));
        let mut json = json("chaqmoq");
        json["tyres"]["grip"] = share.into();
        json["body"]["mass"] = (960.0 / share).into();
        world.set_car_spec(id, read(&json).unwrap());
        drive(&mut world, id, GAS, 5.0).speed
    });
    assert!(speeds[1] > speeds[0] * 1.3, "{speeds:?}");
}

#[test]
fn broken_files_are_refused_by_name() {
    let good = json("karvon");
    for (path, value) in [
        ("body/mass", serde_json::json!(0)),
        ("body/mass", serde_json::json!("heavy")),
        ("engine/torque", serde_json::json!([])),
        ("gearbox/gears", serde_json::json!([])),
        ("gearbox/gears/1", serde_json::json!(9.0)),
        ("tyres/best_angle", serde_json::json!(null)),
        ("suspension/frequency/1", serde_json::json!(1e9)),
    ] {
        let mut json = good.clone();
        *json.pointer_mut(&format!("/{path}")).unwrap() = value;
        let error = read(&json).unwrap_err().0;
        assert!(error.starts_with(&path[..8].replace('/', ".")), "{error}");
    }
}
