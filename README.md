# Toshkent viloyati: ochiq dunyo

Toshkent viloyatining haqiqiy shaharlarida haydash va yashash o'yini. Brauzerda, telefon va kompyuterda ishlaydi.

- Qoidalar va texnologiyalar: [CLAUDE.md](CLAUDE.md)
- Fazalar: [docs/PROMPTS.md](docs/PROMPTS.md)
- Hozirgi holat: [docs/STATUS.md](docs/STATUS.md)

## Kerakli dasturlar

| Dastur | Versiya | Qayerdan |
| --- | --- | --- |
| Node.js | 24 yoki yangiroq (CI 26 da ishlaydi) | https://nodejs.org |
| pnpm | 12.31.0 | `npm install -g pnpm@12.31.0` |
| Rust | 1.100.0, `rust-toolchain.toml` orqali o'zi tanlanadi | https://rustup.rs |
| wasm-bindgen CLI | 0.2.132, `Cargo.toml` dagi bilan bir xil | `cargo install wasm-bindgen-cli --version 0.2.132 --locked` |
| Docker | Compose v2 bilan | https://www.docker.com/products/docker-desktop |

Windows'da Rust uchun Visual Studio'ning "Desktop development with C++" qismi ham kerak.
Agar `rustup show` `windows-gnu` ni ko'rsatsa, shu papkada bir marta bajaring:

```bash
rustup override set 1.100.0-x86_64-pc-windows-msvc
rustup target add wasm32-unknown-unknown
```

## Ishga tushirish

Docker Desktop ochiq bo'lsin, keyin:

```bash
pnpm install
pnpm dev
```

`pnpm dev` WASM'ni yig'adi, `.env` faylini yaratadi, PostgreSQL va Redis'ni yoqadi, so'ng klientni ochadi: http://localhost:5173.
`http://localhost:5173/?backend=webgl2` WebGL 2 ni majburan yoqadi.
Klient `Ctrl+C` bilan to'xtaydi. Bazalar ishlab turadi, ularni `pnpm dev:stop` to'xtatadi; ma'lumotlar saqlanib qoladi.

PostgreSQL 55432, Redis 56379 portda va faqat shu kompyuterdan ochiq. Portni `.env` da o'zgartirish mumkin:
`POSTGRES_PORT` bilan `DATABASE_URL` ni, `REDIS_PORT` bilan `REDIS_URL` ni birga o'zgartiring.

## Tekshiruvlar

```bash
cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
pnpm build:wasm
pnpm typecheck && pnpm lint && pnpm test && pnpm i18n:check
pnpm test:e2e   # haqiqiy Google Chrome'da, u o'rnatilgan bo'lishi kerak
```

`pnpm build:wasm` Rust simulyatsiyasini brauzer uchun yig'adi. Rust kodi o'zgarsa, `pnpm test` dan oldin uni qayta bajaring.
Native va WASM natijalari bitta fayl bilan solishtiriladi: [determinism.json](crates/sim/tests/determinism.json).

`pnpm format` kodni formatlaydi. `pnpm bench` Phase 0 ning M4 bosqichida qo'shiladi.
