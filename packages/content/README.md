Cars, missions, shops and exam questions as JSON with JSON Schema. Filled in from Phase 2.

- `cars/*.json`: what each car is made of. `schema/car.schema.json` explains every number. `expected` holds the
  ranges that `cargo test` measures the car against.
- `life.json`: how long a day takes, and when the power fails.
- `places.json`: where the menu can put the car, for each map.
- `sounds.json`: how loud and how high everything sounds.
- `streets.json`: speed limits without a sign, and the spelling of some street names.
- `surfaces.json`: the grip of everything solid on the map, dry, wet and under snow.
- `walker.json`: how somebody on foot moves. `walking.json`: the camera that follows them.

`pnpm test` checks the files against their schemas.
