# Tashkent Region Open World

A multiplayer open-world driving and life game set in the real towns of Tashkent Region, Uzbekistan. It runs in the browser on phones and PCs from one codebase.

Pilot area: Yangiyo'l, 5x5 km. Second area: the Chirchiq - G'azalkent - Chorvoq corridor. Full phase plan and prompts: `docs/PROMPTS.md`.

## Languages and stack

| Part | Choice |
| --- | --- |
| Simulation (vehicles, character, traffic, rules) | Rust crate, compiled to WASM for the client and linked natively into the server |
| Game server and API | Rust: tokio, axum, sqlx |
| Physics | Rapier 3D with `enhanced-determinism` |
| Rendering | TypeScript (strict), three.js `WebGPURenderer` with its WebGL 2 fallback, TSL materials |
| UI | React, in a DOM layer separate from the 3D canvas |
| Realtime transport | WebTransport datagrams and streams, WebSocket fallback |
| Voice | LiveKit, self-hosted |
| Data | PostgreSQL, Redis |
| Map pipeline (offline) | Python 3, osmium, GeoPandas, Rasterio, trimesh |
| Tests | cargo test, Vitest, pytest, Playwright |

Do not add another language, engine or database without an ADR in `docs/adr/` that the owner has approved.

## Repository layout

- `apps/client` - Vite app: rendering, UI, input, audio
- `crates/sim` - pure simulation. No networking, no rendering, no clock, no I/O
- `crates/sim-wasm` - thin wasm-bindgen wrapper: sim, prediction, snapshot decoding
- `crates/protocol` - every network message, versioned. TypeScript types are generated from it
- `crates/game-server` - rooms, tick loop, interest management
- `crates/api` - accounts, economy, missions, exams, social, admin
- `packages/content` - cars, missions, shops, questions as JSON with JSON Schema
- `packages/i18n` - `uz.json`, `ru.json`, `en.json`
- `tools/mapgen` - map pipeline
- `assets-src` - source models and textures, plus `LICENSES.md`
- `bench` - performance scenes and stored baselines
- `infra` - docker-compose, deployment, monitoring

## Rules that never bend

1. The client sends inputs and intents, never results. Money, inventory, mission rewards, race times and exam scores are computed on the server.
2. No user-facing string in code. Every key exists in uz, ru and en, or CI fails. Uzbek is Latin script and uses the correct ʻ letter in oʻ and gʻ.
3. No real car, shop or company names, logos or recognisable copies of their designs. Vehicles and shops are original.
4. Every third-party asset is listed in `assets-src/LICENSES.md` with source URL, author and licence. Unknown licence means it does not enter the repo.
5. No geometry, textures or images from Google Maps, Google Earth or Street View.
6. "© OpenStreetMap contributors" stays reachable from the main menu and the map screen.
7. WebGL 2 must stay playable. WebGPU-only features are optional extras.
8. Prices, speeds, handling values and missions live in `packages/content`, not in code.
9. No secrets in the repo. Use environment variables and keep `.env.example` current.

## Coordinates

- Source data: EPSG:4326. Working space: EPSG:32642 (UTM 42N), metres.
- World axes: X = east, Y = up, Z = south (Z = -northing).
- Each region has its own local origin. Keep physics coordinates within 4 km of it, because f32 loses precision further out.
- Rendering is camera-relative.
- Tile size: 500 m. Render mesh, collision mesh and road graph are separate files.

## Performance budgets

These are starting targets, not measurements. Change them only through an ADR with bench data.

| | Mid-range phone | PC |
| --- | --- | --- |
| Frame rate | 30 | 60 |
| Draw calls | 150 | 500 |
| Triangles in view | 400k | 2M |
| GPU texture memory | 200 MB | 800 MB |
| First playable download | 15 MB | 35 MB |
| Simulation per frame | 4 ms | 2 ms |

Emulated viewports do not measure phone speed. Say so in reports, and ask the owner for a real-device run where a phone FPS number is required.

## Responsive rules

- Works from 360x640 to 2560x1440, in portrait for menus and landscape for driving.
- Touch targets are at least 44x44 CSS px. Respect `env(safe-area-inset-*)`.
- Keyboard, gamepad and touch map to the same input actions.
- Russian strings are often longer. Test layouts in all three languages.

## How to work

1. Read this file and the current phase in `docs/PROMPTS.md` first.
2. Start each phase in plan mode. List milestones, files, risks and open questions, then wait for approval.
3. One milestone per branch and pull request. Do not start the next phase early.
4. Library APIs change. Check the current official docs before using three.js WebGPU/TSL, Rapier, wtransport or LiveKit, then pin exact versions.
5. Write tests with the code. A bug fix starts with a failing test.
6. For visual work, take screenshots, look at them, and compare with the reference before calling it done.
7. Never weaken a test, a budget or a rule to make a check pass. Report the failure.
8. Explain Rust decisions in plain words in the PR text. The owner knows Python and PHP well and is new to Rust.

Before finishing a milestone:

```bash
cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
pnpm typecheck && pnpm lint && pnpm test && pnpm i18n:check
pnpm bench
```

End every milestone with a short report: what works, how it was checked, bench change against the baseline, known problems, next step. Say clearly what was not tested.
