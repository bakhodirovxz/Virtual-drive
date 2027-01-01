// `pnpm build:wasm`: compiles crates/sim-wasm and writes the JS bindings to its pkg folder.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));

function fail(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

const version = /^wasm-bindgen = "=(.+)"$/m.exec(readFileSync('Cargo.toml', 'utf8'))?.[1];
if (!version) fail('Cargo.toml must pin wasm-bindgen to an exact version.');

const cli = spawnSync('wasm-bindgen', ['--version'], { encoding: 'utf8' });
if (cli.error || cli.stdout.trim() !== `wasm-bindgen ${version}`)
  fail(`Run: cargo install wasm-bindgen-cli --version ${version} --locked`);

const target = 'wasm32-unknown-unknown';
// Copies fewer small functions into the places that call them: 45 kB less to download, and the
// physics of 30 cars takes 2 % longer. The server keeps the compiler's usual choice.
process.env.CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS = '-C llvm-args=-inline-threshold=40';
for (const [command, ...args] of [
  ['cargo', 'build', '--locked', '--release', '-p', 'sim-wasm', '--target', target],
  [
    'wasm-bindgen',
    '--target=web',
    // Function names for debugging: 31 kB that the player would download.
    '--remove-name-section',
    '--out-dir=crates/sim-wasm/pkg',
    `target/${target}/release/sim_wasm.wasm`,
  ],
]) {
  const { status } = spawnSync(command, args, { stdio: 'inherit' });
  if (status !== 0) process.exit(status ?? 1);
}
