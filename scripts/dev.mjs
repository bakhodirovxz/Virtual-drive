// `pnpm dev`: the WASM build, PostgreSQL and Redis in Docker, then the client dev server.
// `pnpm dev:stop`: stops the two containers. Their data stays in Docker volumes.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));

function fail(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

if (!existsSync('.env')) {
  copyFileSync('.env.example', '.env');
  console.log('Created .env from .env.example');
}

const docker = spawnSync('docker', ['info'], { stdio: 'ignore' });
if (docker.error) fail('Docker is not installed. See README.md.');
if (docker.status !== 0) fail('Docker is not running. Start Docker Desktop and try again.');

if (!process.argv.includes('--stop')) {
  const wasm = spawnSync(process.execPath, ['scripts/build-wasm.mjs'], { stdio: 'inherit' });
  if (wasm.status !== 0) process.exit(wasm.status ?? 1);
}

const compose = (...args) =>
  spawnSync(
    'docker',
    ['compose', '--env-file', '.env', '-f', 'infra/docker-compose.yml', ...args],
    {
      stdio: 'inherit',
    },
  ).status;

if (process.argv.includes('--stop')) process.exit(compose('down') ?? 1);
if (compose('up', '-d', '--wait') !== 0) fail('PostgreSQL or Redis did not start. See above.');

// One command string, because pnpm is a .cmd file on Windows and needs a shell.
const client = spawn('pnpm --filter client dev', { stdio: 'inherit', shell: true });
client.on('exit', (code) => process.exit(code ?? 0));
