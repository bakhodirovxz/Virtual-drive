# Holat

Hozirgi faza: **Phase 0**, reja: [plans/phase-0.md](plans/phase-0.md).

| Bosqich | Holat |
| --- | --- |
| M1 repo, `pnpm dev`, CI | Kod tayyor. CI GitHub'da hali ishga tushmagan: remote yo'q |
| M2 simulyatsiya va WASM | Kod tayyor. Native va WASM xeshlari Windows'da mos; Linux CI'da tekshiriladi |
| M3 klient va uch til | Kod tayyor. Brauzer testlari Windows'dagi Chrome'da o'tdi |
| M4 bench va telefon | Kod tayyor. Haqiqiy telefonda FPS hali o'lchanmagan |

Phase 0 yopilishi uchun qolgani:

- GitHub repozitoriysi ochiq (public) bo'lib chiqdi. Egasi uni yopishi yoki ochiq yuborishga rozi bo'lishi kerak.
- CI'da barcha tekshiruvlar, shu jumladan Linux'dagi native va WASM xeshlari o'tishi kerak.
- Egasi bitta Android va bitta iPhone'da FPS o'lchashi kerak: [phone-fps.md](phone-fps.md).
