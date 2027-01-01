//! `cargo run --release -p sim --example drive_roads -- <folder of a built map> [minutes]`
//! Three cars drive along the road graph. It fails when one falls through the ground or tips
//! over, and lists every place where one got stuck.

#[path = "../tests/common/mod.rs"]
mod common;

use common::*;
use rand_chacha::ChaCha8Rng;
use rand_chacha::rand_core::{Rng, SeedableRng};
use rapier3d::na::{ComplexField, RealField};
use serde_json::Value;
use sim::{CarId, Controls, Input, Surface, World};
use std::path::Path;

type Point = [f32; 3];

struct Edge {
    ends: [usize; 2],
    /// May be driven from start to end, and from end to start.
    open: [bool; 2],
    width: f32,
    speed: f32,
    line: Vec<Point>,
}

/// Reads roads.bin. tools/mapgen/mapgen/graph_file.py describes every field.
fn read_edges(file: &[u8]) -> Vec<Edge> {
    assert_eq!(&file[..4], b"TRG1");
    let int = |at: usize| u32::from_le_bytes(file[at..at + 4].try_into().unwrap()) as usize;
    let float = |at: usize| f32::from_le_bytes(file[at..at + 4].try_into().unwrap());
    let first_edge = 32 + int(4) * 16;
    let first_point = first_edge + int(8) * 40;
    (0..int(8))
        .map(|i| {
            let at = first_edge + i * 40;
            let points = (0..int(at + 20)).map(|j| first_point + (int(at + 16) + j) * 12);
            Edge {
                ends: [int(at + 8), int(at + 12)],
                open: [file[at + 34] > 0, file[at + 35] > 0],
                width: f32::from(u16::from_le_bytes([file[at + 38], file[at + 39]])) / 100.0,
                speed: f32::from(file[at + 36]).max(20.0) / 3.6,
                line: points
                    .map(|p| [float(p), float(p + 4), float(p + 8)])
                    .collect(),
            }
        })
        .collect()
}

/// Closes dead ends one after another, so that a car never has to turn round.
fn close_dead_ends(edges: &mut [Edge], nodes: usize) {
    loop {
        let (mut ins, mut outs) = (vec![0; nodes], vec![0; nodes]);
        for edge in edges.iter() {
            for way in 0..2 {
                if edge.open[way] {
                    outs[edge.ends[way]] += 1;
                    ins[edge.ends[1 - way]] += 1;
                }
            }
        }
        let mut closed = false;
        for edge in edges.iter_mut() {
            for way in 0..2 {
                // Coming back on the same road does not count as a way on.
                let back = usize::from(edge.open[1 - way]);
                let dead = outs[edge.ends[1 - way]] <= back || ins[edge.ends[way]] <= back;
                if edge.open[way] && dead {
                    edge.open[way] = false;
                    closed = true;
                }
            }
        }
        if !closed {
            return;
        }
    }
}

struct Driver {
    id: CarId,
    name: &'static str,
    edge: (usize, usize),
    /// The way ahead: a point every two metres, and the speed that is allowed there.
    route: Vec<(Point, f32)>,
    next: usize,
    still: u32,
    /// Steps that are left of driving backwards, away from a wall.
    backing: u32,
    times_backed: u32,
    driven: f32,
    fastest: f32,
    lowest_upright: f32,
}

const GAP: f32 = 2.0;

/// Appends one road to the route, on its right-hand lane.
fn append(route: &mut Vec<(Point, f32)>, edge: &Edge, way: usize) {
    let mut line = edge.line.clone();
    if way == 1 {
        line.reverse();
    }
    let aside = if edge.open[1 - way] && edge.width > 5.5 {
        edge.width / 4.0
    } else {
        0.0
    };
    for pair in line.windows(2) {
        let (a, b) = (pair[0], pair[1]);
        let long = apart(a, b);
        if long < 0.01 {
            continue;
        }
        let (x, z) = ((b[0] - a[0]) / long, (b[2] - a[2]) / long);
        let count = (long / GAP).ceil() as u32;
        for i in 0..count {
            let share = i as f32 / count as f32;
            let at = [0, 1, 2].map(|k| a[k] + (b[k] - a[k]) * share);
            route.push(([at[0] - z * aside, at[1], at[2] + x * aside], edge.speed));
        }
    }
}

fn angle(mut value: f32) -> f32 {
    use std::f32::consts::{PI, TAU};
    while value > PI {
        value -= TAU;
    }
    while value < -PI {
        value += TAU;
    }
    value
}

/// Direction at the beginning or the end of a road.
fn heading(edge: &Edge, way: usize, at_end: bool) -> f32 {
    let line = &edge.line;
    let (a, b) = if at_end == (way == 0) {
        (line[line.len() - 2], line[line.len() - 1])
    } else {
        (line[0], line[1])
    };
    let turn = if way == 0 { 1.0 } else { -1.0 };
    RealField::atan2((b[0] - a[0]) * turn, (b[2] - a[2]) * turn)
}

impl Driver {
    fn plan(&mut self, edges: &[Edge], rng: &mut ChaCha8Rng) {
        while self.route.len() < self.next + 100 {
            let (edge, way) = self.edge;
            let here = edges[edge].ends[1 - way];
            let choices: Vec<_> = (0..edges.len())
                .flat_map(|e| [(e, 0), (e, 1)])
                .filter(|&(e, w)| e != edge && edges[e].open[w] && edges[e].ends[w] == here)
                .collect();
            // No turning back on the spot, unless there is no other way.
            let out = heading(&edges[edge], way, true);
            let gentle: Vec<_> = choices
                .iter()
                .copied()
                .filter(|&(e, w)| angle(heading(&edges[e], w, false) - out).abs() < 2.0)
                .collect();
            let choices = if gentle.is_empty() { choices } else { gentle };
            self.edge = choices[rng.next_u32() as usize % choices.len()];
            append(&mut self.route, &edges[self.edge.0], self.edge.1);
        }
        if self.next > 1000 {
            self.route.drain(..self.next - 10);
            self.next = 10;
        }
    }

    fn controls(&mut self, car: &Seen) -> Controls {
        let ahead = 3.0 + car.speed.max(0.0) * 0.45;
        while apart(self.route[self.next].0, car.at) < ahead {
            self.next += 1;
        }
        let target = self.route[self.next].0;
        let (x, z) = (target[0] - car.at[0], target[2] - car.at[2]);
        let off = angle(car.yaw - RealField::atan2(-x, -z));
        let bend = 2.0 * sin_cos(off).0 / apart(target, car.at);
        let json = json(self.name);
        let number = |path: &str| json.pointer(path).unwrap().as_f64().unwrap() as f32;
        let most = ComplexField::tan(number("/steering/angle").to_radians());
        let steer = (bend * number("/wheels/base") / most).clamp(-1.0, 1.0);

        // Slow enough for every bend that comes within the braking distance.
        let mut wish = f32::MAX;
        for i in (self.next.max(8) - 4)..self.next + 50 {
            let [a, b, c] = [i - 4, i, i + 4].map(|k| self.route[k.min(self.route.len() - 1)].0);
            let head = |a: Point, b: Point| RealField::atan2(b[0] - a[0], b[2] - a[2]);
            let turn = angle(head(b, c) - head(a, b)).abs() / (4.0 * GAP);
            let here = ComplexField::sqrt(2.5 / turn.max(1e-4)).min(self.route[i].1);
            let away = (i.saturating_sub(self.next) as f32 * GAP + ahead - 6.0).max(0.0);
            wish = wish.min(ComplexField::sqrt(here * here + 2.0 * 2.5 * away));
        }
        let wish = wish.max(2.5);
        // A wall in a narrow corner: back with the wheels the other way, as a person would.
        if self.still > 60 && self.backing == 0 {
            self.backing = 150;
            self.times_backed += 1;
        }
        if self.backing > 0 {
            self.backing -= 1;
            return Controls {
                steer: -steer,
                brake: 0.5,
                ..ROLL
            };
        }
        Controls {
            steer,
            throttle: ((wish - car.speed) * 0.5).clamp(0.0, 1.0),
            brake: ((car.speed - wish - 0.5) * 0.3).clamp(0.0, 1.0),
            ..ROLL
        }
    }
}

fn main() {
    let folder = std::env::args().nth(1).expect("the folder of a built map");
    let minutes = std::env::args()
        .nth(2)
        .map_or(10.0, |m| m.parse::<f32>().expect("minutes"));
    let folder = Path::new(&folder);
    let read = |path: &str| -> Value {
        serde_json::from_slice(&std::fs::read(path).expect(path)).expect("valid JSON")
    };
    let manifest = read(folder.join("manifest.json").to_str().unwrap());
    let content = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../packages/content/surfaces.json"
    );
    let known = read(content);
    let number = |value: &Value| value.as_f64().expect("a number") as f32;
    let names = manifest["surfaces"].as_array().unwrap().iter();
    let surfaces = names
        .map(|name| name.as_str().unwrap())
        .chain(["ground"])
        .map(|name| {
            let surface = &known["surfaces"][name];
            Surface {
                friction: number(&surface["friction"]),
                grip: ["dry", "wet", "snow"].map(|w| number(&surface["grip"][w])),
                rolling: number(&surface["rolling"]),
            }
        });
    let mut world = World::with_map(1, 0, number(&manifest["tile"]), surfaces.collect());
    for (name, origin) in manifest["tiles"].as_object().unwrap() {
        let (column, row) = name.split_once('_').unwrap();
        let id = (column.parse().unwrap(), row.parse().unwrap());
        let file = std::fs::read(folder.join(name).join("collision.bin")).unwrap();
        world
            .add_tile(id, [0, 1, 2].map(|i| number(&origin[i])), &file)
            .unwrap();
    }
    world.step(Input::default());

    let mut edges = read_edges(&std::fs::read(folder.join("roads.bin")).unwrap());
    let nodes = edges.iter().flat_map(|e| e.ends).max().unwrap() + 1;
    close_dead_ends(&mut edges, nodes);
    let open: Vec<_> = (0..edges.len())
        .flat_map(|e| [(e, 0), (e, 1)])
        .filter(|&(e, w)| edges[e].open[w])
        .collect();
    assert!(!open.is_empty(), "every road of this map ends somewhere");
    println!(
        "{} of {} ways can be driven for ever",
        open.len(),
        edges.len() * 2
    );

    let mut rng = ChaCha8Rng::seed_from_u64(1);
    let mut place = |world: &mut World, name: &'static str| {
        let edge = open[rng.next_u32() as usize % open.len()];
        let mut driver = Driver {
            id: 0,
            name,
            edge,
            route: Vec::new(),
            next: 0,
            still: 0,
            backing: 0,
            times_backed: 0,
            driven: 0.0,
            fastest: 0.0,
            lowest_upright: 1.0,
        };
        append(&mut driver.route, &edges[edge.0], edge.1);
        driver.plan(&edges, &mut rng);
        let [a, b] = [driver.route[0].0, driver.route[2].0];
        let yaw = RealField::atan2(a[0] - b[0], a[2] - b[2]);
        let ground = world.height_below([a[0], a[1] + 3.0, a[2]]).unwrap_or(a[1]);
        driver.id = world.add_car(spec(name), [a[0], ground + 0.05, a[2]], yaw);
        driver
    };
    let (mut stuck, mut bad) = (0, 0);
    for (name, _) in CARS {
        let mut rides = vec![place(&mut world, name)];
        for step in 0..(minutes * 3600.0) as u32 {
            let car = see_only(&world);
            let driver = rides.last_mut().unwrap();
            driver.driven += car.speed.abs() / 60.0;
            driver.fastest = driver.fastest.max(car.speed);
            driver.lowest_upright = driver.lowest_upright.min(car.upright);
            driver.still = if car.speed.abs() < 0.4 {
                driver.still + 1
            } else {
                0
            };
            let road = driver.route[driver.next].0;
            let fallen = car.at[1] < road[1] - 4.0;
            let tipped = car.upright < 0.5;
            if fallen || tipped || driver.still > 300 || driver.times_backed > 12 {
                let what = if fallen {
                    "FELL"
                } else if tipped {
                    "TIPPED"
                } else {
                    "stuck"
                };
                println!(
                    "  {name} {what} after {:.0} s at east {:.1}, north {:.1}, damage {:.2}, wheels on {:?}",
                    step as f32 / 60.0,
                    car.at[0],
                    -car.at[2],
                    car.damage,
                    car.surfaces
                );
                stuck += u32::from(!fallen && !tipped);
                bad += u32::from(fallen || tipped);
                world.remove_car(driver.id);
                rides.push(place(&mut world, name));
                continue;
            }
            driver.plan_again(&edges, step);
            let controls = driver.controls(&car);
            let id = driver.id;
            world.set_controls(id, controls);
            world.step(Input::default());
        }
        let car = see_only(&world);
        println!(
            "{name}: {:.1} km, backed {} times, up to {:.0} km/h, leaned to {:.3}, damage {:.2}, {:.1} l left",
            rides.iter().map(|r| r.driven).sum::<f32>() / 1000.0,
            rides.iter().map(|r| r.times_backed).sum::<u32>(),
            rides.iter().map(|r| r.fastest).fold(0.0, f32::max) * 3.6,
            rides.iter().map(|r| r.lowest_upright).fold(1.0, f32::min),
            car.damage,
            car.fuel
        );
        world.remove_car(rides.last().unwrap().id);
    }
    println!("{stuck} times stuck, {bad} times fallen or tipped over");
    assert_eq!(bad, 0);
}

/// The only car in the world.
fn see_only(world: &World) -> Seen {
    see(world, 0)
}

impl Driver {
    fn plan_again(&mut self, edges: &[Edge], step: u32) {
        let mut rng = ChaCha8Rng::seed_from_u64(u64::from(step));
        self.plan(edges, &mut rng);
    }
}
