//! `cargo run --release -p sim --example load_tiles -- <folder of a built map>`
//! Loads every collision tile, and prints how long that takes and how much it holds.
#![allow(clippy::disallowed_types)] // measuring time is the point of this program

use sim::{Input, World};
use std::time::Instant;

fn main() {
    let folder = std::env::args().nth(1).expect("the folder of a built map");
    let mut times = Vec::new();
    for entry in std::fs::read_dir(folder)
        .expect("the folder exists")
        .flatten()
    {
        let Ok(file) = std::fs::read(entry.path().join("collision.bin")) else {
            continue;
        };
        let mut world = World::with_map(1, 0, 500.0, vec![sim::Surface::ROAD; 10]);
        let start = Instant::now();
        world
            .queue_tile((0, 0), [0.0; 3], &file)
            .unwrap_or_else(|e| panic!("{:?}: {e}", entry.path()));
        let milliseconds = |start: Instant| start.elapsed().as_secs_f64() * 1000.0;
        let (read, mut longest) = (milliseconds(start), 0.0_f64);
        loop {
            let piece = Instant::now();
            let more = world.build_queued();
            longest = longest.max(milliseconds(piece));
            if !more {
                break;
            }
        }
        let added = milliseconds(start);
        let start = Instant::now();
        world.step(Input::default());
        let stepped = milliseconds(start);
        times.push((
            added,
            read,
            longest,
            stepped,
            file.len() / 1024,
            entry.file_name(),
        ));
    }
    times.sort_by(|a, b| a.0.total_cmp(&b.0));
    println!(
        "{} tiles; all ms, reading, longest piece, first step, KB, name",
        times.len()
    );
    for i in [0, times.len() / 2, times.len() - 1] {
        println!("{:.2?}", times[i]);
    }
}
