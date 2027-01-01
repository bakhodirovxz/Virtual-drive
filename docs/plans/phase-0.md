# Phase 0 rejasi: poydevor

Holat: **tasdiqlangan** (2027-01-01). Jarayon: [STATUS.md](../STATUS.md).

## Bosqichlar

Har biri alohida branch va pull request.

| № | Natija | Asosiy fayllar | Qanday tekshiriladi |
| --- | --- | --- | --- |
| M1 | Repo, Cargo va pnpm workspace, PostgreSQL va Redis, `pnpm dev`, CI skeleti, README | `Cargo.toml`, `rust-toolchain.toml`, `pnpm-workspace.yaml`, `infra/docker-compose.yml`, `.github/workflows/ci.yml`, `.env.example` | Toza klondan faqat README bo'yicha ishga tushirish |
| M2 | Simulyatsiya: 60 Hz qadam, `World`, seed'li tasodifiy sonlar, yiquvchi qutilar, WASM qobiq | `crates/sim`, `crates/sim-wasm` | 10 000 qadamda native va WASM xeshi bir xil |
| M3 | Klient: WebGPU va WebGL 2, erkin kamera, debug paneli, qurilma yo'qolganda xabar, uch til | `apps/client`, `packages/i18n` | Vitest, Playwright, skrinshotlar, `pnpm i18n:check` |
| M4 | Bench sahnasi, `pnpm bench`, hajm chegarasi, telefonda HTTPS orqali ochish yo'riqnomasi | `bench/`, README | 2 o'lcham x 2 backend uchun JSON; egasi telefonda FPS yozadi |

`PROMPTS.md` M1 da `docs/PROMPTS.md` ga ko'chadi, chunki `CLAUDE.md` uni shu yerdan qidiradi.
`game-server`, `api`, `protocol`, `content` va `mapgen` M1 da faqat bo'sh skelet bo'ladi.

## Muhim qarorlar

- **Xesh testi qutilarni harakatda ushlaydi.** Sinovda qutilar 600 qadamgacha tinchib qoldi,
  600- va 10 000-qadam xeshi bir xil chiqdi. Bunday test xatoni ko'rsatmaydi. Shuning uchun
  har 30 qadamda input orqali turtki beriladi.
- **`sin`, `cos`, `sqrt` kabi funksiyalar** `sim` ichida faqat nalgebra trait'lari orqali
  chaqiriladi. Rapier hujjati shuni talab qiladi.
- **Transformlar** WASM xotirasidagi bitta `Float32Array` orqali o'qiladi. WASM xotirasi
  kengaysa, eski view yaroqsiz bo'ladi, shuning uchun u har kadrda tekshiriladi.
- **i18n** uchun kutubxona qo'shilmaydi: JSON fayllar va kichik tipli funksiya yetarli.

## Versiyalar

| Kutubxona | Versiya | Manba |
| --- | --- | --- |
| Rust | 1.100.0, edition 2024 | o'rnatilgan toolchain |
| rapier3d | 0.36.1, `enhanced-determinism` | [determinizm](https://rapier.rs/docs/user_guides/rust/determinism), [feature'lar](https://docs.rs/crate/rapier3d/latest/features) |
| wasm-bindgen va CLI | 0.2.132, ikkalasi bir xil | [CLI](https://wasm-bindgen.github.io/wasm-bindgen/reference/cli.html) |
| rand_chacha | 0.10.1 | faqat crates.io |
| three, @types/three | 0.188.0 | [WebGPURenderer](https://threejs.org/docs/pages/WebGPURenderer.html), r188 manba kodi |
| vite | 8.4.6 | [qo'llanma](https://vite.dev/guide/), [server](https://vite.dev/config/server-options) |
| @vitejs/plugin-react | 6.4.0 | faqat npm |
| @vitejs/plugin-basic-ssl | 2.3.0 | Vite server sahifasi |
| react, react-dom | 19.3.1 | faqat npm |
| typescript | 6.0.3 | faqat npm |
| typescript-eslint, eslint | 8.79.0, 10.17.0 | faqat npm |
| vitest | 5.1.2 | faqat npm |
| @playwright/test | 1.66.1 | [brauzerlar](https://playwright.dev/docs/browsers) |
| pnpm | 12.31.0 | faqat npm |
| prettier | 3.10.3 | faqat npm |

"Faqat npm" yoki "faqat crates.io" degani: versiya reyestrdan olingan, hujjat sahifasi hali
o'qilmagan. U kutubxona ishlatiladigan bosqichda o'qiladi.

TypeScript'ning eng yangi versiyasi 7.1.2, lekin typescript-eslint 8.79.0 `<6.1.0` talab qiladi.
Shuning uchun 6.0.3 tanlandi. PostgreSQL va Redis image versiyalari: 18.7 va 8.12.2 (Docker Hub, M1 da tanlandi).

## Oldindan tekshirilgani

Loyihadan tashqaridagi sinov: 100 quti, rapier3d 0.36.1, Windows native va Node.js ichidagi WASM.

| Qadam | Seed | Native xesh | WASM xesh |
| --- | --- | --- | --- |
| 600 | 1 | `1e6b572e2a2b954a` | `1e6b572e2a2b954a` |
| 10 000 | 1 | `85ad3d9f5634a511` | `85ad3d9f5634a511` |
| 10 000 | 2 | `fd303f54ea2b8569` | `fd303f54ea2b8569` |

Linux, haqiqiy brauzer va telefon protsessori hali tekshirilmagan. WASM fayli gzip bilan 0,8 MB.

## Xavflar

| Xavf | Chora |
| --- | --- |
| Bu kompyuterda rust-lang.org va crates.io'ga ulanish tez-tez uziladi | Lock fayllar, qayta urinish sozlamasi, CI'da kesh |
| CI mashinasida odatda GPU yo'q | CI sahna ochilishini tekshiradi; FPS bazasi shu kompyuterda (AMD Radeon) olinadi |
| Emulyatsiya telefon tezligini ko'rsatmaydi | Hisobotda yoziladi; haqiqiy FPS'ni egasi o'lchaydi |
| Telefonda o'zi imzolangan sertifikat ogohlantirish beradi | README'da Android va iPhone uchun qadamlar |
| Docker Desktop o'rnatilgan, lekin ishlamayapti | `pnpm dev` buni aniqlab, tushunarli xabar beradi |

## Ochiq savollar

1. CI uchun GitHub repozitoriysi kerak. Yopiq (private) repo taklif qilinadi.
2. FPS qaysi Android va iPhone modellarida o'lchanadi? M4 gacha javob yetarli.
