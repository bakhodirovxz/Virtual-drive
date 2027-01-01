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
Shaharni ko'rish uchun avval xarita yig'ilgan bo'lishi kerak, [Xarita quvuri](#xarita-quvuri) ga qarang. Xarita bo'lmasa
klient oddiy maydonni ko'rsatadi.

Manzilga qo'shsa bo'ladiganlar (`/?a=1&b=2` ko'rinishida):

| Qo'shimcha | Nima qiladi |
| --- | --- |
| `backend=webgl2` | WebGL 2 ni majburan yoqadi |
| `at=-216,771,5,190,-3` | Shu joydan boshlaydi: sharqqa va shimolga metr, balandlik, yo'nalish (0 shimol, 90 sharq), qiyalik |
| `scene=floor`, `scene=bench` | Xaritasiz oddiy maydon yoki og'ir sinov sahnasi |
| `resolution=0.5` | Piksellarning bir qismini chizadi, sekin kompyuter uchun (0.1 dan 1 gacha) |
| `tour=drive`, `tour=map` | 120 km/soat bilan 1 km yurish yoki butun xaritani aylanish. Natija `window.tourResult` da |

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

`pnpm test:e2e` uchun kichik sinov shahri kerak, uni bir marta yasang (`tools/mapgen` da, Python o'rnatilgach):
`PYTHONPATH=. .venv/Scripts/python tests/make_demo.py data/build/demo`. PowerShell'da oldin `$env:PYTHONPATH = '.'`.

`pnpm build:wasm` Rust simulyatsiyasini brauzer uchun yig'adi. Rust kodi o'zgarsa, `pnpm test` dan oldin uni qayta bajaring.
Native va WASM natijalari bitta fayl bilan solishtiriladi: [determinism.json](crates/sim/tests/determinism.json).

`pnpm format` kodni formatlaydi.

## Unumdorlik

`pnpm bench` og'ir sahnani (2000 bino, 200 daraxt, soyali quyosh, 100 quti) ikki o'lcham va ikki backend'da, keyin
haqiqiy shaharda 120 km/soat bilan yurishni ikki backend'da o'lchaydi (xarita yig'ilgan bo'lishi kerak). Natijani `bench/results/latest.json` ga yozadi va [bench/baseline.json](bench/baseline.json) bilan solishtiradi.

- Taxminan bir yarim daqiqa ishlaydi. Shu paytda kompyuterda boshqa og'ir ish qilmang.
- Vaqtlar faqat baza olingan kompyuterda solishtiriladi. Boshqasida faqat chizish buyruqlari, uchburchaklar va teksturalar tekshiriladi.
- Ataylab qilingan o'zgarishdan keyin bazani `pnpm bench:update` yangilaydi. Sababini pull request'da yozing.
- Kichik ekran o'lchami telefon tezligini ko'rsatmaydi, telefonni alohida o'lchash kerak.

`pnpm size` yig'ilgan klient hajmini [bench/size-limits.json](bench/size-limits.json) bilan solishtiradi (`pnpm build` dan keyin).

## Xarita quvuri

`tools/mapgen` ochiq xarita ma'lumotidan o'yin xaritasini yasaydi. Python 3.13 kerak. Hozircha yuklaydi, hisobot yozadi va shaharni (yo'llar, binolar, daraxtlar) 500 m li tile'larga bo'lib yig'adi. Tekstura va modellarni siqish uchun Node ham kerak: avval repo ildizida `pnpm install`.

```bash
cd tools/mapgen
python -m venv .venv
.venv/Scripts/python -m pip install -e ".[dev]"      # Linux va macOS'da .venv/bin/python
.venv/Scripts/python -m mapgen fetch --area yangiyol   # 174 MB, aloqa uzilsa davom etadi
.venv/Scripts/python -m mapgen report --area yangiyol  # birinchi marta 2-3 daqiqa, keyin kesh bilan tez
.venv/Scripts/python -m mapgen build --area yangiyol   # kesh bilan taxminan 2 daqiqa
.venv/Scripts/python -m pytest
```

`build` natijasi `tools/mapgen/data/build/yangiyol` da (repo'ga kirmaydi):

| Fayl | Ichida |
| --- | --- |
| `buildings.parquet` | Binolar: shakl, tur, balandlik va balandlik qayerdan olingani |
| `roads.bin` | Yo'l grafi: chorrahalar, polosalar, kenglik, tezlik, burilish qoidalari. Format: [graph_file.py](tools/mapgen/mapgen/graph_file.py) |
| `<x>_<y>/full.glb` | Yaqindan ko'rinadigan to'liq tile: yo'l, bino, yer, eshik, balkon, sim va h.k. |
| `<x>_<y>/light.glb` | O'rta masofa uchun yengil tile |
| `<x>_<y>/far.glb` | Uzoq masofa uchun eng yengil, birlashtirilgan tile |
| `<x>_<y>/collision.bin` | To'qnashuv shakli, ko'rinadigan modeldan alohida. Format: [collision.py](tools/mapgen/mapgen/collision.py) |
| `outlines.bin` | Bino konturlari, xarita oynasi va balandlik manbasi ko'rinishi uchun. Format: [outlines.py](tools/mapgen/mapgen/outlines.py) |
| `<x>_<y>/props.bin` | Daraxt va jihozlar qayerda turishi |
| `models.glb` | Daraxt, chiroq, belgi va boshqa jihozlar modeli, har biri to'liq va yengil |
| `town.ktx2`, `props.ktx2` | Umumiy teksturalar, videokarta xotirasida ham siqilgan holda turadi |
| `manifest.json` | Hajm va xeshlar. Bir xil ma'lumotdan bir xil xesh chiqadi |

`build` oxirida o'zini tekshiradi va quyidagilardan biri buzilsa xato bilan to'xtaydi: yo'llar OSM'dan 1 m dan ko'p
siljimagan, yer yo'ldan chiqib qolmagan, ko'prik ostida poyezd va mashina uchun joy bor, yo'l ustida bino, devor yoki
daraxt yo'q, telefon va kompyuter byudjetlari eng og'ir ko'rinishda ham saqlanadi.

Taxmin qoidalari: [rules/buildings.json](tools/mapgen/rules/buildings.json) va [rules/roads.json](tools/mapgen/rules/roads.json), bino uslublari: [rules/styles.json](tools/mapgen/rules/styles.json), daraxt va jihozlar:
[rules/props.json](tools/mapgen/rules/props.json), yer qoplami: [rules/ground.json](tools/mapgen/rules/ground.json), qaysi masofada qaysi tile
ko'rinishi: [rules/lod.json](tools/mapgen/rules/lod.json).

Uylari bir-biriga ulangan eski mahallalar: [rules/mahalla.json](tools/mapgen/rules/mahalla.json). Qaysi hudud shunday
ekani hudud sozlamasidagi `mahallas` da yoziladi. Shu faylda `additions` OpenStreetMap'da yo'q narsani qo'shadi,
`corrections` esa noto'g'ri tegni almashtiradi. Ma'lumotda uyi yo'q hovliga uy **taxminan** qo'yiladi va
`buildings.parquet` da manbasi `assumption` deb belgilanadi. Google yoki Yandex rasmidan shakl ko'chirilmaydi: aniq shakl
kerak bo'lsa, uni openstreetmap.org da chizib, `fetch` ni qayta ishga tushirish kerak.

Hisobot: [reports/yangiyol.md](reports/yangiyol.md). Hudud sozlamasi: [tools/mapgen/areas/yangiyol.json](tools/mapgen/areas/yangiyol.json).

## Haqiqiy telefonda ochish

WebGPU faqat HTTPS orqali ishlaydi, shuning uchun sertifikatni server o'zi yaratadi.

1. Telefon va kompyuterni bitta Wi-Fi'ga ulang.
2. `pnpm phone` ni ishga tushiring. Windows Firewall so'rasa, faqat "Private networks" ga ruxsat bering.
3. Terminaldagi `Network` manzillaridan Wi-Fi yozilganini telefonda oching, oxiriga `/?scene=bench` qo'shing.
   Masalan: `https://192.168.1.50:4173/?scene=bench`.
4. Brauzer sertifikat haqida ogohlantiradi, chunki uni hech kim tasdiqlamagan. Bu sizning kompyuteringiz, davom eting:
   - Android Chrome: **Advanced**, keyin **Proceed**.
   - iPhone Safari: **Show Details**, keyin **visit this website**.
5. 30 soniya kuting, chap yuqoridagi FPS, kadr vaqti va grafika turini yozib oling.
6. WebGL 2 uchun `/?scene=bench&backend=webgl2` bilan takrorlang.

Natijalar [docs/phone-fps.md](docs/phone-fps.md) ga yoziladi. Ish tugagach serverni `Ctrl+C` bilan to'xtating.
