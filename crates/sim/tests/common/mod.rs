//! The cars of `packages/content/cars`, as the game reads them, and ground to drive on.
#![allow(dead_code)] // every test file uses a part of it

use rapier3d::na::{ComplexField, RealField};
use serde_json::Value;
use sim::{CarError, CarId, CarSpec, Controls, FLOATS_PER_CAR, Input, Surface, WalkerSpec, World};

pub const CARS: [(&str, &str); 3] = [
    (
        "chaqmoq",
        include_str!("../../../../packages/content/cars/chaqmoq.json"),
    ),
    (
        "karvon",
        include_str!("../../../../packages/content/cars/karvon.json"),
    ),
    (
        "zumrad",
        include_str!("../../../../packages/content/cars/zumrad.json"),
    ),
];

pub fn read(json: &Value) -> Result<CarSpec, CarError> {
    CarSpec::read(&|path| {
        let pointer = format!("/{}", path.replace('.', "/"));
        json.pointer(&pointer)?.as_f64().map(|v| v as f32)
    })
}

pub fn json(name: &str) -> Value {
    let (_, text) = CARS.iter().find(|(n, _)| *n == name).expect("a known car");
    serde_json::from_str(text).expect("valid JSON")
}

pub fn spec(name: &str) -> CarSpec {
    read(&json(name)).expect("a complete car")
}

pub fn person() -> WalkerSpec {
    let text = include_str!("../../../../packages/content/walker.json");
    let json: Value = serde_json::from_str(text).expect("valid JSON");
    WalkerSpec::read(&|path| json.get(path)?.as_f64().map(|v| v as f32)).expect("complete")
}

pub const GAS: Controls = Controls {
    throttle: 1.0,
    handbrake: 0.0,
    ..Controls::PARKED
};
pub const BRAKE: Controls = Controls {
    throttle: 0.0,
    brake: 1.0,
    ..GAS
};
pub const ROLL: Controls = Controls {
    throttle: 0.0,
    ..GAS
};

/// The numbers of one car, by name.
#[derive(Clone, Copy, Debug)]
pub struct Seen {
    pub at: [f32; 3],
    /// Upwards part of the car's own up. 1 stands straight, below 0 lies on its roof.
    pub upright: f32,
    /// Direction of the nose in radians, growing to the left.
    pub yaw: f32,
    pub heights: [f32; 4],
    pub slips: [f32; 4],
    pub surfaces: [f32; 4],
    pub speed: f32,
    pub rpm: f32,
    pub gear: f32,
    pub fuel: f32,
    pub damage: f32,
}

pub fn see(world: &World, id: CarId) -> Seen {
    let mut out = Vec::new();
    world.write_cars(&mut out);
    let n = &out[id as usize * FLOATS_PER_CAR..][..FLOATS_PER_CAR];
    assert!(n.iter().all(|v| v.is_finite()), "{n:?}");
    let [x, y, z, w] = [n[3], n[4], n[5], n[6]];
    let wheel = |offset: usize| std::array::from_fn(|i| n[7 + i * 5 + offset]);
    Seen {
        at: [n[0], n[1], n[2]],
        upright: 1.0 - 2.0 * (x * x + z * z),
        yaw: RealField::atan2(2.0 * (x * z + w * y), 1.0 - 2.0 * (x * x + y * y)),
        heights: wheel(0),
        slips: wheel(3),
        surfaces: wheel(4),
        speed: n[27],
        rpm: n[28],
        gear: n[29],
        fuel: n[31],
        damage: n[32],
    }
}

pub fn drive(world: &mut World, id: CarId, controls: Controls, seconds: f32) -> Seen {
    world.set_controls(id, controls);
    for _ in 0..(seconds * 60.0) as u32 {
        world.step(Input::default());
    }
    see(world, id)
}

/// A car that has settled on an endless dry road.
pub fn on_road(spec: CarSpec) -> (World, CarId) {
    let mut world = World::new(1, 0);
    let id = world.add_car(spec, [0.0; 3], 0.0);
    drive(&mut world, id, Controls::PARKED, 1.0);
    (world, id)
}

pub fn sin_cos(angle: f32) -> (f32, f32) {
    (ComplexField::sin(angle), ComplexField::cos(angle))
}

/// Distance on the map.
pub fn apart(a: [f32; 3], b: [f32; 3]) -> f32 {
    let (x, z) = (a[0] - b[0], a[2] - b[2]);
    ComplexField::sqrt(x * x + z * z)
}

pub const SIZE: f32 = 500.0;
const GRID: usize = 51; // 10 m apart

/// A block that stands out of the ground: west, east, north, south and top, and its surface.
pub type Block = ([f32; 5], u8);

/// A `collision.bin` with its middle at the origin: ground with the given height, and blocks.
pub fn tile(height: impl Fn(f32, f32) -> f32, blocks: &[Block]) -> Vec<u8> {
    let mut out = b"TCO1".to_vec();
    for count in [GRID, blocks.len() * 8, blocks.len() * 10, 0] {
        out.extend((count as u32).to_le_bytes());
    }
    let spacing = SIZE / (GRID - 1) as f32;
    out.extend(spacing.to_le_bytes());
    let mut number = |value: f32, steps: f32| out.extend(((value * steps) as i16).to_le_bytes());
    let at = |i: usize| i as f32 * spacing - SIZE / 2.0;
    for row in 0..GRID {
        for column in 0..GRID {
            number(height(at(column), at(row)), 512.0);
        }
    }
    for ([west, east, north, south, top], _) in blocks {
        for y in [*top, top - 2.0] {
            for [x, z] in [[west, north], [east, north], [east, south], [west, south]] {
                number(*x, 64.0);
                number(y, 512.0);
                number(*z, 64.0);
            }
        }
    }
    for block in 0..blocks.len() as u16 {
        let mut triangle = |corners: [u16; 3]| {
            for corner in corners {
                out.extend((block * 8 + corner).to_le_bytes());
            }
        };
        triangle([0, 2, 1]);
        triangle([0, 3, 2]);
        for a in 0..4 {
            let b = (a + 1) % 4;
            triangle([a, b, b + 4]);
            triangle([a, b + 4, a + 4]);
        }
    }
    for (_, surface) in blocks {
        out.extend([*surface; 10]);
    }
    out
}

pub const ROAD: u8 = 0;
pub const GRASS: u8 = 1;

/// A world with one tile around the origin, and a car on it that has settled.
pub fn on_tile(file: &[u8], spec: CarSpec, at: [f32; 3], yaw: f32) -> (World, CarId) {
    let grass = Surface {
        friction: 0.6,
        grip: [0.55, 0.38, 0.25],
        rolling: 0.06,
    };
    let mut world = World::with_map(1, 0, SIZE, vec![Surface::ROAD, grass, grass]);
    // Tiles begin at whole multiples of their size, so this one is moved by half of it.
    world
        .add_tile((0, 0), [SIZE / 2.0, 0.0, -SIZE / 2.0], file)
        .expect("a good tile");
    world.step(Input::default());
    let at = [at[0] + SIZE / 2.0, at[1], at[2] - SIZE / 2.0];
    let id = world.add_car(spec, at, yaw);
    drive(&mut world, id, Controls::PARKED, 1.5);
    (world, id)
}
