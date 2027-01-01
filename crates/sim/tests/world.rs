use sim::{FLOATS_PER_BODY, Input, MAX_BODIES, MAX_PUSH, World};

fn run(seed: u32, push: [f32; 3]) -> u64 {
    let mut world = World::new(seed, 10);
    for _ in 0..60 {
        world.step(Input { push });
    }
    world.state_hash()
}

#[test]
fn seed_and_input_both_change_the_result() {
    let base = run(1, [0.0; 3]);
    assert_eq!(base, run(1, [0.0; 3]));
    assert_ne!(base, run(2, [0.0; 3]));
    assert_ne!(base, run(1, [1.0, 0.0, 0.0]));
}

#[test]
fn every_step_changes_the_hash() {
    let mut world = World::new(1, 0);
    let before = world.state_hash();
    world.step(Input::default());
    assert_eq!(world.tick(), 1);
    assert_ne!(before, world.state_hash());
}

#[test]
fn bad_numbers_are_ignored_and_large_ones_are_limited() {
    let calm = run(1, [0.0; 3]);
    assert_eq!(calm, run(1, [f32::NAN, f32::INFINITY, f32::NEG_INFINITY]));
    assert_eq!(
        run(1, [MAX_PUSH, 0.0, -MAX_PUSH]),
        run(1, [f32::MAX, 0.0, f32::MIN])
    );
}

#[test]
fn transforms_have_a_fixed_size_and_reuse_the_buffer() {
    let mut world = World::new(1, 5);
    let mut out = Vec::new();
    world.write_transforms(&mut out);
    let address = out.as_ptr();
    world.step(Input::default());
    world.write_transforms(&mut out);
    assert_eq!(out.len(), 5 * FLOATS_PER_BODY);
    assert_eq!(out.as_ptr(), address);
}

#[test]
fn body_count_is_limited() {
    assert_eq!(World::new(1, u32::MAX).body_count(), MAX_BODIES as usize);
}
