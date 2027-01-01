# Holat

Hozirgi faza: **Phase 1**, reja: [plans/phase-1.md](plans/phase-1.md).

| Phase 1 bosqichi | Holat |
| --- | --- |
| M1 ma'lumot hisoboti | `main` da (pull request #6): [reports/yangiyol.md](../reports/yangiyol.md). Egasi siljitilgan hududni tanladi |
| M2 toza ma'lumot, relyef, yo'l grafi | Ko'rib chiqishda |
| M3 dan M6 gacha | Boshlanmagan. M3 dan oldin telefon FPS kerak |

## Phase 0

| Bosqich | Holat |
| --- | --- |
| M1 repo, `pnpm dev`, CI | `main` da (pull request #1) |
| M2 simulyatsiya va WASM | `main` da (pull request #2). Xeshlar Windows va Linux'da mos |
| M3 klient va uch til | `main` da (pull request #3) |
| M4 bench va telefon | `main` da (pull request #4) |

Phase 0 yopilishi uchun qolgani: egasi bitta Android va bitta iPhone'da FPS o'lchashi kerak: [phone-fps.md](phone-fps.md).

Ma'lum cheklov: CI mashinasida GPU yo'q. WebGPU qurilmasi yo'qolishi testi u yerda o'tkazib yuboriladi va faqat
GPU'li kompyuterda `pnpm test:e2e` bilan tekshiriladi.
