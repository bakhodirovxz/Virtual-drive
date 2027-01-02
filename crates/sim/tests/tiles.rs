//! Collision tiles: reading them, standing on them, and waiting for them.

use sim::{FLOATS_PER_BODY, Input, Surface, TileError, World};

const SIZE: f32 = 500.0;
const GRID: usize = 11; // 50 m apart
const ROAD: u8 = 0;
const WALL: u8 = 1;

/// A small `collision.bin`: ground with the given height in metres, a road plate one metre
/// above it in the middle, 20 m wide, and a post.
fn file(height: impl Fn(f32, f32) -> f32, surface: u8) -> Vec<u8> {
    let mut out = b"TCO1".to_vec();
    for count in [GRID as u32, 4, 2, 1] {
        out.extend(count.to_le_bytes());
    }
    let spacing = SIZE / (GRID - 1) as f32;
    out.extend(spacing.to_le_bytes());
    let mut number = |value: f32, steps: f32| out.extend(((value * steps) as i16).to_le_bytes());
    for row in 0..GRID {
        for column in 0..GRID {
            let at = |i: usize| i as f32 * spacing - SIZE / 2.0;
            number(height(at(column), at(row)), 512.0);
        }
    }
    for [x, z] in [[-10.0, -10.0], [-10.0, 10.0], [10.0, 10.0], [10.0, -10.0]] {
        number(x, 64.0);
        number(1.0, 512.0);
        number(z, 64.0);
    }
    for corner in [0u16, 1, 2, 0, 2, 3] {
        out.extend(corner.to_le_bytes());
    }
    for value in [100 * 64, 0, 0, 25, 400i16] {
        out.extend(value.to_le_bytes());
    }
    out.extend([surface; 2]);
    out
}

fn flat() -> Vec<u8> {
    file(|_, _| 0.0, ROAD)
}

fn world(bodies: u32) -> World {
    let surfaces = [0.9, 0.3, 0.6].map(|friction| Surface {
        friction,
        ..Surface::ROAD
    });
    World::with_map(1, bodies, SIZE, surfaces.to_vec())
}

fn run(world: &mut World, steps: u32) -> Vec<f32> {
    for _ in 0..steps {
        world.step(Input::default());
    }
    let mut out = Vec::new();
    world.write_transforms(&mut out);
    out
}

fn lowest(transforms: &[f32]) -> f32 {
    let heights = transforms.chunks(FLOATS_PER_BODY).map(|b| b[1]);
    heights.fold(f32::INFINITY, f32::min)
}

#[test]
fn ground_has_the_right_height_in_every_corner() {
    let mut world = world(0);
    // Different along both axes, so swapped or mirrored rows would show.
    let slope = |x: f32, z: f32| 20.0 + x * 0.05 + z * 0.02;
    world
        .add_tile((2, -1), [1250.0, 30.0, 250.0], &file(slope, ROAD))
        .unwrap();
    run(&mut world, 1);
    for (x, z) in [
        (-240.0, -240.0),
        (240.0, -240.0),
        (-240.0, 240.0),
        (90.0, 240.0),
    ] {
        let height = world.height_below([1250.0 + x, 200.0, 250.0 + z]).unwrap();
        assert!((height - 30.0 - slope(x, z)).abs() < 0.02, "{height}");
    }
}

#[test]
fn road_wall_and_post_are_solid() {
    let mut world = world(0);
    world
        .add_tile((0, 0), [250.0, 0.0, -250.0], &flat())
        .unwrap();
    run(&mut world, 1);
    let height = |x: f32| world.height_below([x, 100.0, -250.5]);
    assert!((height(255.0).unwrap() - 1.0).abs() < 0.01);
    assert!(height(300.0).unwrap().abs() < 0.01);
    let post = world.height_below([350.0, 100.0, -250.0]).unwrap();
    assert!((post - 4.0).abs() < 0.01);
    assert_eq!(height(700.0), None);
    let surface = |x: f32| world.ground_below([x, 100.0, -250.5]).map(|(_, s)| s);
    assert_ne!(surface(255.0), surface(300.0));
}

#[test]
fn boxes_come_to_rest_on_the_road_even_when_they_fall_fast() {
    let mut world = world(30);
    world
        .add_tile((0, 0), [250.0, 0.0, -250.0], &flat())
        .unwrap();
    world.place_boxes([250.0, 400.0, -250.0]); // about 85 m/s at the ground
    let end = run(&mut world, 60 * 25);
    assert!(lowest(&end) > 0.2, "a box fell through: {}", lowest(&end));
    assert!(lowest(&end) < 2.0, "the boxes never landed");
}

#[test]
fn boxes_wait_until_their_ground_arrives() {
    let mut world = world(10);
    world.place_boxes([250.0, 5.0, -250.0]);
    let before = run(&mut world, 1);
    assert_eq!(before, run(&mut world, 120));
    world
        .add_tile((0, 0), [250.0, 0.0, -250.0], &flat())
        .unwrap();
    let landed = run(&mut world, 300);
    assert_ne!(before, landed);
    assert!(lowest(&landed) > 1.0);
    world.remove_tile((0, 0));
    assert_eq!(world.tile_count(), 0);
    assert_eq!(landed, run(&mut world, 120));
}

/// How far boxes slide after the same push.
fn slide(surface: u8) -> f32 {
    let mut world = world(1);
    world
        .add_tile((0, 0), [250.0, 0.0, -250.0], &file(|_, _| 0.0, surface))
        .unwrap();
    world.place_boxes([250.0, 1.5, -250.0]);
    let start = run(&mut world, 120);
    world.step(Input {
        push: [8.0, 0.0, 0.0],
    });
    let end = run(&mut world, 240);
    (end[0] - start[0]).abs()
}

#[test]
fn every_surface_has_its_own_grip() {
    let (rough, smooth) = (slide(ROAD), slide(WALL));
    assert!(rough > 0.05 && smooth > rough * 1.3, "{rough} {smooth}");
}

#[test]
fn same_tiles_in_the_same_order_give_the_same_state() {
    let hash = || {
        let mut world = world(20);
        for id in [(0, 0), (-1, 0)] {
            let x = id.0 as f32 * SIZE + 250.0;
            world.add_tile(id, [x, 0.0, -250.0], &flat()).unwrap();
        }
        world.place_boxes([0.0, 3.0, -250.0]); // across the border of two tiles
        run(&mut world, 300);
        world.remove_tile((-1, 0));
        run(&mut world, 60);
        world.state_hash()
    };
    assert_eq!(hash(), hash());
}

#[test]
fn a_queued_tile_appears_when_its_last_piece_is_ready() {
    let (mut queued, mut whole) = (world(3), world(3));
    whole
        .add_tile((0, 0), [250.0, 0.0, -250.0], &flat())
        .unwrap();
    queued
        .queue_tile((0, 0), [250.0, 0.0, -250.0], &flat())
        .unwrap();
    while !queued.has_tile((0, 0)) {
        assert!(queued.build_queued());
    }
    assert!(!queued.build_queued());
    for world in [&mut queued, &mut whole] {
        world.place_boxes([250.0, 3.0, -250.0]);
        run(world, 100);
    }
    assert_eq!(queued.state_hash(), whole.state_hash());

    queued
        .queue_tile((1, 0), [750.0, 0.0, -250.0], &flat())
        .unwrap();
    queued.remove_tile((1, 0)); // changed our mind before it was built
    assert!(!queued.build_queued());
    assert_eq!(queued.tile_count(), 1);
}

#[test]
fn broken_files_are_refused() {
    let mut world = world(1);
    let mut add = |file: &[u8]| world.add_tile((0, 0), [0.0; 3], file);
    let good = flat();
    assert_eq!(add(&good), Ok(()));
    assert_eq!(add(b""), Err(TileError::WrongLength));
    for end in 0..good.len() {
        assert!(add(&good[..end]).is_err(), "{end}");
    }
    let changed = |at: usize, value: u8| {
        let mut file = good.clone();
        file[at] = value;
        file
    };
    assert_eq!(add(&changed(0, 0)), Err(TileError::NotATile));
    assert_eq!(add(&changed(good.len() - 1, 9)), Err(TileError::BadNumber));
    let first_triangle = good.len() - 2 - 10 - 12;
    assert_eq!(add(&changed(first_triangle, 4)), Err(TileError::BadNumber));
    for at in 4..24 {
        let _ = add(&changed(at, 0xff)); // whatever it answers, it must not crash
    }
}
