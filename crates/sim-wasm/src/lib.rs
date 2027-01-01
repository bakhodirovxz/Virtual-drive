//! Thin wasm-bindgen wrapper around [`sim`]. Use it through `js/index.ts`.

use sim::{Input, World};
use wasm_bindgen::JsError;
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

    /// See [`World::with_map`].
    pub fn with_map(seed: u32, bodies: u32, tile_size: f32, frictions: Vec<f32>) -> Self {
        Self {
            world: World::with_map(seed, bodies, tile_size, frictions),
            transforms: Vec::new(),
        }
    }

    /// See [`World::queue_tile`].
    pub fn queue_tile(
        &mut self,
        column: i32,
        row: i32,
        x: f32,
        y: f32,
        z: f32,
        file: &[u8],
    ) -> Result<(), JsError> {
        Ok(self.world.queue_tile((column, row), [x, y, z], file)?)
    }

    pub fn build_queued(&mut self) -> bool {
        self.world.build_queued()
    }

    pub fn has_tile(&self, column: i32, row: i32) -> bool {
        self.world.has_tile((column, row))
    }

    pub fn remove_tile(&mut self, column: i32, row: i32) {
        self.world.remove_tile((column, row));
    }

    pub fn height_below(&self, x: f32, y: f32, z: f32) -> Option<f32> {
        self.world.height_below([x, y, z])
    }

    pub fn place_boxes(&mut self, x: f32, y: f32, z: f32) {
        self.world.place_boxes([x, y, z]);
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
