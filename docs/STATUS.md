# Holat

Hozirgi faza: **Phase 1**, reja: [plans/phase-1.md](plans/phase-1.md).

| Phase 1 bosqichi | Holat |
| --- | --- |
| M1 ma'lumot hisoboti | `main` da (pull request #6): [reports/yangiyol.md](../reports/yangiyol.md). Egasi siljitilgan hududni tanladi |
| M2 toza ma'lumot, relyef, yo'l grafi | `main` da (pull request #7) |
| M3 yo'l geometriyasi | `main` da (pull request #8) |
| M4 binolar, daraxtlar, jihozlar | `main` da (pull request #9). Egasi 12 joy nomini berdi, rasmlarni ko'rib tasdiqlashi kerak |
| M5 tile'lar, LOD, collision, detallar | `main` da (pull request #10) |
| M5b 2020-2026 yilgi suratlarga moslash, temir yo'l | Ko'rib chiqishda |
| M6 klientda oqim bilan yuklash | Boshlanmagan |

Egasining qarori (2027-01-01): hozircha faqat veb, telefon uchun alohida versiya yo'q. Telefon FPS o'lchovi kutilmaydi.

## Phase 0

| Bosqich | Holat |
| --- | --- |
| M1 repo, `pnpm dev`, CI | `main` da (pull request #1) |
| M2 simulyatsiya va WASM | `main` da (pull request #2). Xeshlar Windows va Linux'da mos |
| M3 klient va uch til | `main` da (pull request #3) |
| M4 bench va telefon | `main` da (pull request #4) |

Telefonda FPS o'lchanmagan ([phone-fps.md](phone-fps.md)). Egasi uni keyinga qoldirdi.

Ma'lum cheklov: CI mashinasida GPU yo'q. WebGPU qurilmasi yo'qolishi testi u yerda o'tkazib yuboriladi va faqat
GPU'li kompyuterda `pnpm test:e2e` bilan tekshiriladi.
