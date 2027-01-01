//! Prints what the cars can do: `cargo run --release --example car_numbers`.

#[path = "../tests/common/mod.rs"]
mod common;

use common::*;

fn main() {
    for (name, _) in CARS {
        let (mut world, id) = on_road(spec(name));
        let still = see(&world, id);
        println!("{name}: {still:.3?}");
        let (mut time, mut hundred) = (0.0, None);
        for second in 1..=90 {
            for _ in 0..60 {
                let now = drive(&mut world, id, GAS, 1.0 / 59.0);
                time += 1.0 / 60.0;
                if hundred.is_none() && now.speed > 100.0 / 3.6 {
                    hundred = Some(time);
                }
            }
            if second <= 16 || second % 20 == 0 {
                let s = see(&world, id);
                println!(
                    "  {second:3} s {:6.1} km/h gear {} {:5.0} rpm slip {:.2?} x {:.2}",
                    s.speed * 3.6,
                    s.gear,
                    s.rpm,
                    s.slips,
                    s.at[0]
                );
            }
        }
        println!("  0-100: {hundred:?}");
    }
}
