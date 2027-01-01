# Holat

Hozirgi faza: **Phase 0**, reja: [plans/phase-0.md](plans/phase-0.md).
Keyingi faza: Phase 1, reja tasdiq kutmoqda: [plans/phase-1.md](plans/phase-1.md).

| Bosqich | Holat |
| --- | --- |
| M1 repo, `pnpm dev`, CI | Pull request #1, CI o'tdi |
| M2 simulyatsiya va WASM | Pull request #2, CI o'tdi. Xeshlar Windows va Linux'da mos |
| M3 klient va uch til | Pull request #3, CI o'tdi |
| M4 bench va telefon | Pull request #4, CI o'tdi |

Phase 0 yopilishi uchun qolgani: egasi bitta Android va bitta iPhone'da FPS o'lchashi kerak: [phone-fps.md](phone-fps.md).

Ma'lum cheklov: CI mashinasida GPU yo'q. WebGPU qurilmasi yo'qolishi testi u yerda o'tkazib yuboriladi va faqat
GPU'li kompyuterda `pnpm test:e2e` bilan tekshiriladi.
