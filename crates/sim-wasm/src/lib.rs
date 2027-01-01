//! Thin wasm-bindgen wrapper around [`sim`]. Use it through `js/index.ts`.

use sim::{Input, World};
use wasm_bindgen::prelude::wasm_bindgen;

#[wasm_bindgen]
pub struct WasmWorld {
    world: World,
    transforms: Vec<f32>,
}

#[wasm_bindgen]
impl WasmWorld {
    #[wasm_bindgen(constructor)]
    pub fn new(seed: u32, bodies: u32) -> Self {
        Self {
            world: World::new(seed, bodies),
            transforms: Vec::new(),
        }
    }

    pub fn step(&mut self, push_x: f32, push_y: f32, push_z: f32) {
        self.world.step(Input {
            push: [push_x, push_y, push_z],
        });
    }

    /// Refreshes the transforms and returns their address in WASM memory.
    pub fn read_transforms(&mut self) -> *const f32 {
        self.world.write_transforms(&mut self.transforms);
        self.transforms.as_ptr()
    }

    /// How many numbers `read_transforms` wrote.
    pub fn transforms_len(&self) -> usize {
        self.transforms.len()
    }

    pub fn state_hash(&self) -> u64 {
        self.world.state_hash()
    }
}
