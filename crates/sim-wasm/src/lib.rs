//! Thin wasm-bindgen wrapper around [`sim`]. Use it through `js/index.ts`.

use sim::{CarError, CarSpec, Controls, Input, Stride, Surface, WalkerSpec, Weather, World};
use wasm_bindgen::JsError;
use wasm_bindgen::prelude::wasm_bindgen;

#[wasm_bindgen]
extern "C" {
    /// A JSON file that JavaScript has parsed already. This keeps a JSON reader out of the
    /// download.
    pub type NumberFile;

    #[wasm_bindgen(method)]
    fn number(this: &NumberFile, path: &str) -> Option<f64>;
}

fn spec(file: &NumberFile) -> Result<CarSpec, CarError> {
    CarSpec::read(&|path| file.number(path).map(|value| value as f32))
}

#[wasm_bindgen]
pub struct WasmWorld {
    world: World,
    transforms: Vec<f32>,
    cars: Vec<f32>,
    walkers: Vec<f32>,
}

#[wasm_bindgen]
impl WasmWorld {
    #[wasm_bindgen(constructor)]
    pub fn new(seed: u32, bodies: u32) -> Self {
        Self {
            world: World::new(seed, bodies),
            transforms: Vec::new(),
            cars: Vec::new(),
            walkers: Vec::new(),
        }
    }

    /// See [`World::with_map`]. Each surface is five numbers: friction, the grip when dry, wet
    /// and snowy, and rolling.
    pub fn with_map(seed: u32, bodies: u32, tile_size: f32, surfaces: &[f32]) -> Self {
        let surfaces = surfaces.as_chunks::<5>().0.iter();
        let surfaces = surfaces.map(|&[friction, dry, wet, snow, rolling]| Surface {
            friction,
            grip: [dry, wet, snow],
            rolling,
        });
        Self {
            world: World::with_map(seed, bodies, tile_size, surfaces.collect()),
            transforms: Vec::new(),
            cars: Vec::new(),
            walkers: Vec::new(),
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

    /// See [`World::ground_below`].
    pub fn surface_below(&self, x: f32, y: f32, z: f32) -> Option<u8> {
        self.world
            .ground_below([x, y, z])
            .map(|(_, surface)| surface)
    }

    /// See [`World::clear_way`].
    pub fn clear_way(&self, x: f32, y: f32, z: f32, to_x: f32, to_y: f32, to_z: f32) -> f32 {
        self.world.clear_way([x, y, z], [to_x, to_y, to_z])
    }

    pub fn place_boxes(&mut self, x: f32, y: f32, z: f32) {
        self.world.place_boxes([x, y, z]);
    }

    /// See [`World::add_car`].
    pub fn add_car(
        &mut self,
        file: &NumberFile,
        x: f32,
        y: f32,
        z: f32,
        yaw: f32,
    ) -> Result<u32, JsError> {
        Ok(self.world.add_car(spec(file)?, [x, y, z], yaw))
    }

    pub fn set_car_spec(&mut self, id: u32, file: &NumberFile) -> Result<(), JsError> {
        self.world.set_car_spec(id, spec(file)?);
        Ok(())
    }

    pub fn remove_car(&mut self, id: u32) {
        self.world.remove_car(id);
    }

    #[allow(clippy::too_many_arguments)] // JavaScript would have to build an object each time
    pub fn set_controls(
        &mut self,
        id: u32,
        steer: f32,
        throttle: f32,
        brake: f32,
        handbrake: f32,
        abs: bool,
        stability: bool,
    ) {
        let controls = Controls {
            steer,
            throttle,
            brake,
            handbrake,
            abs,
            stability,
        };
        self.world.set_controls(id, controls);
    }

    /// See [`World::add_walker`]. `file` is `packages/content/walker.json`.
    pub fn add_walker(
        &mut self,
        file: &NumberFile,
        x: f32,
        y: f32,
        z: f32,
        yaw: f32,
    ) -> Result<u32, JsError> {
        let spec = WalkerSpec::read(&|path| file.number(path).map(|value| value as f32))?;
        Ok(self.world.add_walker(spec, [x, y, z], yaw))
    }

    pub fn remove_walker(&mut self, id: u32) {
        self.world.remove_walker(id);
    }

    pub fn set_stride(&mut self, id: u32, x: f32, z: f32, run: bool, jump: bool) {
        let towards = [x, z];
        self.world.set_stride(id, Stride { towards, run, jump });
    }

    /// See [`World::enter_car`].
    pub fn enter_car(&mut self, id: u32) -> Option<u32> {
        self.world.enter_car(id)
    }

    /// See [`World::seat`].
    pub fn seat(&mut self, id: u32, car: u32) -> bool {
        self.world.seat(id, car)
    }

    /// See [`World::leave_car`].
    pub fn leave_car(&mut self, id: u32) -> bool {
        self.world.leave_car(id)
    }

    /// Refreshes the numbers of all walkers and returns their address in WASM memory.
    pub fn read_walkers(&mut self) -> *const f32 {
        self.world.write_walkers(&mut self.walkers);
        self.walkers.as_ptr()
    }

    /// How many numbers `read_walkers` wrote.
    pub fn walkers_len(&self) -> usize {
        self.walkers.len()
    }

    /// 0 is dry, 1 wet and 2 snowy.
    pub fn set_weather(&mut self, weather: u8) {
        self.world.set_weather(match weather {
            1 => Weather::Wet,
            2 => Weather::Snow,
            _ => Weather::Dry,
        });
    }

    /// Refreshes the numbers of all cars and returns their address in WASM memory.
    pub fn read_cars(&mut self) -> *const f32 {
        self.world.write_cars(&mut self.cars);
        self.cars.as_ptr()
    }

    /// How many numbers `read_cars` wrote.
    pub fn cars_len(&self) -> usize {
        self.cars.len()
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
