# Claude Code prompts, phase by phase

How to use this file:

1. Save it as `docs/PROMPTS.md`. Put `CLAUDE.md` in the repository root.
2. Start a new Claude Code session for each phase and turn on plan mode.
3. Paste the prompt block for that phase. Review the plan before approving it.
4. Close the phase only when every acceptance item is checked.

Numbers such as player counts and budgets are starting targets. Change them when measurements say so.

## Phase 0. Foundation

```text
Read CLAUDE.md. We are doing Phase 0: the foundation. No game features yet.

GOAL
A monorepo where one Rust simulation crate runs both in the browser (WASM) and on the
server (native), with CI, three languages and a performance bench from day one.

BUILD
1. Repository: Cargo workspace plus pnpm workspace with the layout in CLAUDE.md.
   One command starts everything locally: `pnpm dev`. docker-compose runs PostgreSQL
   and Redis.
2. crates/sim: a fixed 60 Hz step, a World struct, seeded random numbers, and a
   placeholder scene of falling boxes using Rapier with enhanced-determinism.
   The crate must not read the clock or do any I/O.
3. crates/sim-wasm: expose create, step(inputs), read_transforms and state_hash.
   Return transforms through one shared typed array view, not one JS object per body.
4. apps/client: WebGPURenderer with WebGL 2 fallback, a debug free camera, and an
   overlay with FPS, frame time, draw calls, triangles, texture memory and the
   active backend. Add ?backend=webgl2 to force the fallback.
5. Bench scene: 2,000 instanced buildings, 200 trees, one shadow-casting sun and
   100 physics bodies.
6. pnpm bench: Playwright runs the scene at 390x844 and 1440x900 on both backends,
   writes JSON, and compares it with bench/baseline.json.
7. i18n: typed keys, a language switch, and pnpm i18n:check for missing, unused and
   empty keys. Default to the browser language, fall back to Uzbek.
8. CI: format, lint, tests, WASM build, i18n check, bundle size limit.

TESTS
- Same seed and inputs for 10,000 steps give the same state_hash natively and in WASM.
- A lost WebGPU device or a missing adapter falls back or shows a clear message.

NOT IN THIS PHASE
Map, cars, networking, accounts.

ACCEPTANCE
[ ] pnpm dev works from a clean clone using only the README
[ ] Native and WASM hashes match in CI
[ ] Bench JSON exists for both sizes and both backends
[ ] README explains how to open the dev build on a real phone over HTTPS
[ ] The owner has recorded FPS on one mid-range Android phone and one iPhone

Start with a plan. List the exact library versions you will pin and the doc page you
checked for each one.
```

## Phase 1. Yangiyo'l map

```text
Read CLAUDE.md. We are doing Phase 1: turn open map data into streamed 3D tiles.

GOAL
`python -m mapgen build --area yangiyol` produces the whole 5x5 km pilot area with no
manual steps, and the client streams it.

INPUT
- Area config: bbox 69.017,41.090,69.077,41.135 (west,south,east,north). First check
  against OSM that it covers central Yangiyo'l, and tell me if it should move.
- OpenStreetMap: the Geofabrik Uzbekistan .osm.pbf.
- Overture Maps buildings, only where OSM has no building.
- Copernicus GLO-30 elevation. It is a 30 m surface model, so roofs and trees leak in.
- If a download is blocked, stop and give me the exact URL and target path.

STEP A: DATA REPORT FIRST
Before any geometry, write reports/yangiyol.md: number of buildings by source, share
with height or levels, road length by class, missing lanes and speed limits,
disconnected road parts, POI counts. Stop and show me this report.

STEP B: PIPELINE
1. Clip, clean, deduplicate, and convert to EPSG:32642 with a local origin.
   Keep the source id and licence of every feature.
2. Building height: OSM height, then levels x 3 m, then an estimate from building type
   and footprint area. Store which rule was used.
3. Road graph: lanes, direction, turn restrictions, speed, signals, crossings, surface.
   Output a compact binary file used by navigation, traffic and exams.
4. Terrain: remove building bumps, smooth along roads, carve canals, and keep road
   grades plausible. No steps at tile borders.
5. Road mesh: sidewalks, kerbs, junction polygons without overlaps or gaps, markings,
   crossings. Bridges and underpasses must not collapse into one level.
6. Buildings: roof shapes and facades from style kits: 9-storey panel, 4-5 storey brick,
   courtyard house with wall and gate, bazaar row, shopfront, school, factory, new-build.
   Pick by type, area, height and a stable hash, so rebuilds look the same.
7. Vegetation and street furniture from OSM plus rule-based placement by roads.
8. Export 500 m tiles: LOD0, LOD1, a merged far mesh, and a separate collision mesh.
   Use Meshopt, KTX2 and shared texture atlases. Write manifest.json with hashes.

STEP C: CLIENT STREAMING
- Load by distance and driving direction, decode in workers, free GPU memory on unload.
- Limit upload work per frame. No visible holes at 120 km/h.
- Collision tiles always load before render tiles near the player.
- Minimap and a debug view colouring buildings by height source.

TESTS
- pytest on small fixtures: a junction, a roundabout, a bridge, a courtyard building.
- The build is reproducible: two runs give identical hashes.
- A flight across the map returns to the starting GPU memory, within 5 percent.

ACCEPTANCE
[ ] One command builds everything and prints the size of each output type
[ ] Top-down render lines up with OSM roads within 1 m at 20 sampled junctions
[ ] The owner recognises 10 places I will name
[ ] Budgets in CLAUDE.md hold in the densest tile
[ ] OSM and Overture attribution is visible

NOT IN THIS PHASE
Hand-made landmarks, traffic, interiors.
```

## Phase 2. Driving and walking

```text
Read CLAUDE.md. We are doing Phase 2: driving and on-foot movement that feel good on a
keyboard, a gamepad and a phone.

GOAL
A player walks to a car, gets in, drives across Yangiyo'l, parks and gets out.

VEHICLE (crates/sim)
- Ray-cast wheels with spring and damper per wheel. Slip-based tyre grip with
  different values for dry asphalt, wet asphalt, gravel, grass and snow.
- Engine torque curve, automatic gearbox, front/rear/all drive, brake balance,
  handbrake, ABS and stability assist that can be switched off.
- Weight transfer, drag, rolling resistance, fuel use, collision damage as numbers.
- All values come from packages/content/cars/*.json, checked by JSON Schema.
- First three cars: Chaqmoq (small hatchback), Karvon (sedan), Zumrad (mini van).
  Original shapes and badges. Placeholder meshes are fine, copied designs are not.

CHARACTER
- Capsule controller: walk, run, jump, slopes, steps, kerbs. Enter and exit through a
  free door. Never exit into a wall.
- Placeholder rig with idle, walk, run, jump, sit and door animations, using a skeleton
  that Phase 5 can customise.

CAMERA AND INPUT
- Chase, bonnet and on-foot cameras with collision, speed-based FOV and a
  reduced-motion setting.
- One action map for all devices. Keyboard and gamepad can be rebound.
- Touch: left stick on foot; pedals plus a choice of buttons, wheel or tilt in the car.
  Ask for motion permission on iOS only after a tap. Controls can be moved and resized.
- Speed-sensitive steering and smoothing, separate for each input type.

AUDIO
Engine by RPM and load, tyres, wind, indicators, horn, footsteps by surface.
Start audio only after a user gesture.

TESTS
- For each car: 0-100 km/h time, 100-0 braking distance, top speed and turning circle
  stay inside the range written in its JSON.
- A bot drives 10 minutes along the road graph: no falling through the ground, no NaN,
  no flips on normal roads.
- Property test: random inputs never create infinite speed or energy.

ACCEPTANCE
[ ] The three cars feel different, and the owner can describe how
[ ] Playable by thumbs at 844x390 without hiding the road
[ ] Changing a JSON value changes handling without a rebuild in dev mode
[ ] Simulation stays inside its time budget
[ ] Losing window focus or rotating the phone never leaves a key stuck

NOT IN THIS PHASE
Traffic, money, multiplayer.
```

## Phase 3. First playable version

```text
Read CLAUDE.md. We are doing Phase 3: a small game loop worth showing to strangers.

GOAL
A new player opens the link, learns the controls, earns money by taxi, spends it and
wants one more trip. Everything works as a guest.

BACKEND (crates/api)
- Guest account on first play; later upgrade to a real login without losing progress.
- Double-entry ledger in PostgreSQL: append-only entries, integer som, an idempotency
  key on every operation, balance derived from entries, no negative balance.
- Migrations, structured logs, health checks, rate limits, backup and restore script.

TAXI LOOP
1. Go on shift, get an offer with distance, pay and passenger type; accept or decline.
2. Navigation line and spoken-style text hints from the road graph.
3. Pick up, drive, drop off. Passenger mood depends on smoothness, speed, violations
   and time. Lines are short, funny and local, in all three languages.
4. The server computes the fare from its own record of the trip. Until Phase 4 the
   client uploads an input log and the server replays it with crates/sim.

SPENDING
Fuel station, repair, and a car dealer with the three cars. Show the reason when a
purchase is refused. All shop names are invented.

FIRST THREE MINUTES
Playable before the full city loads. Teach by doing, one hint at a time, can be skipped.
First pay arrives within three minutes.

UI
- HUD: speed, map, fuel, money, current task. Phone and PC layouts, not a scaled copy.
- Menus: main, map, garage, wallet history, settings, language, credits.
- Settings: quality, sound, controls, text size, colour-blind safe markers.

ANALYTICS
Anonymous events for load time, tutorial steps, first pay, session length, crashes.
No personal data. Document every event.

TESTS
- Ledger: 100 parallel requests with one idempotency key create one entry.
- An edited or shortened input log earns nothing.
- Playwright plays a full trip in uz, ru and en at 360x640, 844x390 and 1440x900.

ACCEPTANCE
[ ] 10 people who never saw the game finish a trip without help
[ ] First playable download is inside the budget
[ ] No clipped or overlapping text in any language
[ ] Refreshing mid-trip does not lose or duplicate money
[ ] Restoring a backup has been tried once

NOT IN THIS PHASE
Seeing other players, chat, exams, character editor.
```

## Phase 4. Multiplayer and text chat

```text
Read CLAUDE.md. We are doing Phase 4: many players in one town.

GOAL
40 players share one Yangiyo'l room, driving feels local, and cheating does not pay.

SERVER (crates/game-server)
- One room is one tokio task with its own crates/sim World at 60 Hz. No locks inside
  the tick. A slow client can never block a room.
- Clients send numbered inputs. The server simulates players' vehicles itself.
- Snapshots at 20 Hz: quantised, delta-compressed against the last acknowledged one,
  interest radius 300 m, nearest and fastest objects first.
- WebTransport datagrams for state, reliable streams for events. WebSocket fallback
  uses the same message types. Force each with a query flag for testing.
- Protocol version handshake; an old client gets a "please refresh" screen.
- Room types: open town, friends by code or link, race. Reconnect keeps the slot 30 s.
- Graceful deploy: stop new joins, move players, save, exit.

CLIENT
- Prediction and reconciliation run in WASM. Hide small corrections, snap large ones.
- Remote players are interpolated about 100 ms behind, with short extrapolation.
- Collisions with remote cars must not explode. Explain the chosen approach in an ADR.
- Network overlay: ping, loss, corrections per second, bytes per second.

SOCIAL
- Channels: nearby, friends, party. Quick phrases appear in each reader's language.
- Friends, party of 4, shared map marker, emotes, name tags with distance fade.
- Moderation ships together with chat: mute, block, report with context, rate limit,
  link filter, uz/ru/en word filter including mixed Latin and Cyrillic spellings,
  admin page with an audit log and timed bans.

SAFETY AND LOAD
- Validate every message: size, rate, order, range. Fuzz the decoder.
- Bots connect as real clients. Report CPU per tick (p50, p99), memory and traffic.

TESTS
- 40 bots for 30 minutes at 100 ms ping, 30 ms jitter and 2 percent loss.
- Attempts to teleport, speed up, replay inputs or claim money are rejected and logged.

ACCEPTANCE
[ ] p99 tick time stays under 8 ms with 40 players on the target server
[ ] Average download per player is under 25 KB/s
[ ] Own car feels the same at 100 ms ping as offline, in a blind test by the owner
[ ] Switching from Wi-Fi to mobile data recovers without a refresh
[ ] Blocked users cannot reach the blocker in any channel

NOT IN THIS PHASE
Voice, traffic synchronisation, several towns.
```

## Phase 5. Character, missions, licence and shops

```text
Read CLAUDE.md. We are doing Phase 5: identity and progression. Split it into four
milestones and four pull requests, in this order.

5A. CHARACTER EDITOR
- One shared skeleton. Face and body morphs, skin tones, hair, facial hair, clothes,
  headwear including a doʻppi, shoes, accessories.
- Clothing is made of slots with rules for hidden body parts, so nothing pokes through.
- The look is a small versioned JSON. The server checks ownership of each item.
- Merge a finished character into at most 2 draw calls. LODs for crowds.
- Works by touch: rotate, zoom, undo, randomise, saved outfits.

5B. MISSION ENGINE
- Missions are data: requirements, steps, triggers, fail rules, rewards, i18n keys.
  Validate them in CI. Bad data must fail the build, not the player.
- Step types: go to, pick up, deliver, drive gently, beat the time, talk, buy, park,
  photograph, follow. The server owns mission state.
- Content: 3 missions each for taxi, delivery, cargo, race and co-op, plus a 6-part
  story from new driver to owner of a small taxi fleet.
- A dev panel to start any step directly, and a doc on adding a mission without code.

5C. DRIVING LICENCE
- Theory: 20 random questions with a timer, explanations afterwards, retry delay. The
  server stores the answers and sends only questions.
- Write our own questions. Do not copy an existing question bank. Each has a reference
  to the rule it tests. Mark it needs_review until the owner has checked it against the
  current official Uzbek traffic rules. Unreviewed questions never go to production.
- Practice yard: hill start, parallel parking, garage reverse, slalom, tight turn.
- City test: signals, priority, crossings, speed, indicators, safe distance.
- Categories B and C unlock jobs and vehicles. Violations add points and can suspend
  the licence for a while.
- Show clearly that this is a game and not an official exam.

5D. SHOPS AND ECONOMY
- Clothes, car dealer, repair and tuning, fuel, groceries, teahouse, bazaar. Invented
  brands only. Interiors are separate small scenes loaded on entry.
- Garage, insurance, wear, fines. Then a player-owned stall or small fleet.
- An economy simulator script: money earned and spent per hour for casual, regular and
  heavy players. Show the curves before tuning prices.
- No conversion of game money into real money, no paid random boxes.

TESTS
- Every mission can be completed by a scripted bot.
- Reward replay, double purchase and buying without the licence all fail safely.

ACCEPTANCE
[ ] The owner adds a new delivery mission using only JSON and the doc
[ ] 40 different characters on screen stay inside the draw call budget
[ ] Answers never appear in network traffic before submission
[ ] The simulator shows no endless money loop
```

## Phase 6. Voice

```text
Read CLAUDE.md. We are doing Phase 6: proximity voice that is safe by default.

GOAL
Players near each other can talk on phones and PCs, and anyone can stop it instantly.

BUILD
- LiveKit in docker-compose and production config, with TURN over TLS on port 443.
- Short-lived tokens issued by crates/api, tied to the room, the player and the current
  ban state. Clients never see the API secret.
- Proximity: the game server decides who may hear whom. Subscribe within 30 m,
  unsubscribe beyond 40 m, fade by distance with 3D panning, max 8 nearest speakers.
- A separate party channel without distance fade.
- Push-to-talk by default; open mic is opt-in. Voice is off until switched on.
- Ask for the microphone only after the player presses the voice button, with one
  sentence explaining why. Handle denied, missing, busy and unplugged devices.
- Echo cancellation, noise suppression, speaking icon, mic test, input and output choice.
- iOS Safari: audio unlock, interruption by a call, silent switch, return from
  background. Test each one.
- Lower game sound while someone speaks.

SAFETY
- Mute, block and report are at most two taps away. Blocking works both ways.
- Voice is not recorded. Say this in the settings screen and make sure logs and
  LiveKit egress agree with it.
- Accounts marked under 16 have voice with strangers off.
- Admins can remove voice rights for a period; it takes effect within 5 seconds.

TESTS
- 40 bots publishing audio. Report server CPU and traffic per listener.
- Phone matrix: iPhone Safari, Android Chrome, on Wi-Fi and mobile data.

ACCEPTANCE
[ ] Two phones on different mobile networks can talk
[ ] A player 50 m away receives no audio packets, checked in WebRTC stats
[ ] No microphone prompt appears unless the player asked for voice
[ ] Driving FPS does not fall by more than 5 percent with 8 speakers

Ask the owner to do the real-phone checks and give them a short checklist.
```

## Phase 7. Chirchiq - G'azalkent - Chorvoq

```text
Read CLAUDE.md. We are doing Phase 7: a mountain route as a second region.

GOAL
A continuous drive from Chirchiq through G'azalkent to the Chorvoq reservoir, reached
from Yangiyo'l by an in-game bus or train.

BUILD
1. mapgen corridor mode: a buffer of 2 km around a route from the road graph, wider
   around towns and the reservoir. Produce the data report first and stop for review.
2. Terrain: higher mesh detail near roads, cliffs, retaining walls, guard rails.
   Report where 30 m elevation data gives wrong road grades and how you fixed it.
3. Reservoir water with depth colour, shoreline and cheap reflections. Rivers and canals.
4. Distant mountains as a separate low-detail layer beyond the tiles.
5. Several physics origins along the route, with a hand-over that moves the player,
   car, passengers and nearby players together, without a jump.
6. Server: split the route into zones. Changing zone keeps party, voice, mission and
   chat. Players see each other across a zone border.
7. Mountain content: Burgut (crossover), engine braking, brake heat, steep-road signs,
   photo spots, teahouses, cargo and tour missions.
8. Show the dam and similar sites only as they appear in open map data from public
   roads. No interiors, no technical detail.

TESTS
- A bot drives the full route in both directions with day, night and rain.
- Two bots cross a zone border side by side while talking in party chat.

ACCEPTANCE
[ ] No loading screen on the whole route
[ ] No hitch over 50 ms during zone or origin changes on PC
[ ] GPU memory stays flat over three full trips
[ ] Yangiyo'l still builds with identical hashes
```

## Phase 8. Realism

```text
Read CLAUDE.md. We are doing Phase 8: make the towns feel alive. Work in small pull
requests, one system at a time, each behind a quality setting.

TRAFFIC AND PEOPLE (server simulated, in crates/sim)
- Cars follow lanes, signals, priority, gaps and speed limits, overtake with care and
  recover from jams. Driver types: calm, hurried, minibus, truck.
- Pedestrians use sidewalks and crossings, wait at stops, visit shops, react to horns.
- Traffic police and speed cameras: fines, a fair warning, a way to contest.
- Density follows time of day, district and device quality.

SKY AND WEATHER
- Tashkent time with the correct sun position. Live weather from Open-Meteo, cached on
  the server, with a sensible fallback when it is down.
- Rain, puddles, wet reflections, fog, dust, snow. Grip changes with the surface.
- Night: street lights, lit windows, headlights within a fixed light budget.

LOOK
- Physically based materials, colour grading, contact shadows, ambient occlusion on
  high quality. Reflections and temporal anti-aliasing are optional.
- Photo matching: for each picture in assets-src/photos with a location, render the
  same view, compare floors, window rhythm, wall colour and roofline, then fix the
  building through an override file. Mapgen must never overwrite overrides.
- Blur faces and number plates in reference photos before storing them.
- Landmarks: make a list of 15 with the owner and model them one by one.

SOUND
Bazaar, school, railway, birds, a dog in the yard, evening. All from licensed sources.

PERFORMANCE
- Dynamic resolution and automatic quality steps with hysteresis.
- Each pull request reports bench before and after. If a phone budget breaks, the
  feature is off on low quality or it is not merged.

ACCEPTANCE
[ ] Traffic runs 2 hours without a permanent jam
[ ] 30 photo comparisons are stored side by side for the owner to judge
[ ] Low quality still meets the phone budget in rain at night
[ ] The owner picks the game out as Yangiyo'l from 5 unlabelled screenshots
```

## Phase 9. More towns and public launch

```text
Read CLAUDE.md. We are doing Phase 9: repeat the pipeline and prepare for a crowd.

TOWNS
- Candidates: Nurafshon, Olmaliq, Angren, Bekobod, Chirchiq town. Rank them by the data
  report and by what each adds to play, then let the owner choose.
- Adding a town must need only an area config, an override file and content JSON.
  Anything else is a bug in the pipeline: fix it there.
- Travel by road where regions touch, otherwise by bus or train.

SCALE
- Matchmaker that fills rooms and keeps friends together. Rooms start and stop by load.
- Tiles on a CDN with hashed names. Estimate cost per 1,000 daily players for traffic,
  CPU, voice and storage from measured numbers, with your assumptions listed.
- Load test at 3 times the expected peak. Write what breaks first.

OPERATIONS
- Metrics, error tracking with source maps and WASM symbols, alerts, status page.
- Runbooks: deploy, rollback, database restore, chat abuse, attack, weather API down.
- Security review: auth, ledger, admin, tokens, headers, dependencies. Fix the findings.

LAUNCH
- Install as a PWA, share links that open a place on the map, fast first screen.
- Privacy policy, rules, credits and licences in three languages, data deletion on
  request. Mark legal texts as drafts for a lawyer to review.
- Closed test with 50 people, then 500, then open. Set go or no-go numbers beforehand.

ACCEPTANCE
[ ] The second town took no pipeline code that is specific to it
[ ] Rollback was practised and takes under 5 minutes
[ ] The load test report and cost table are in docs/
[ ] No open high-severity security finding
```

## Helper prompts

### Review a pull request

```text
Review this branch as someone who did not write it. Read CLAUDE.md, the phase prompt and
the full diff. Look for: rules broken, trust in client data, missing tests, i18n gaps,
memory leaks, work inside the frame or tick loop, unlicensed assets. Run the checks
yourself. List findings by severity with file, line and a concrete failure case.
Do not change code.
```

### Fix a bug

```text
Bug: [what happened]. Expected: [what should happen].
Device, browser, language: [..]. Steps: [..].
Reproduce it first and write a failing test. Explain the root cause in two sentences,
make the smallest fix, and check whether the same mistake exists elsewhere.
```

### Investigate low FPS

```text
FPS is [x] at [place] on [device]. Measure before changing anything: CPU or GPU bound,
top 5 costs, draw calls, overdraw, texture memory, garbage collection, WASM step time.
Propose up to three fixes with expected gain and visual cost. Apply only the one I pick,
then show bench numbers before and after.
```

### Continue in a new session

```text
Read CLAUDE.md, the current phase in docs/PROMPTS.md and docs/STATUS.md. Check git log
and open branches. Tell me in ten lines what is done, what is broken and what is next.
Wait for my answer. At the end of the session, update docs/STATUS.md.
```
