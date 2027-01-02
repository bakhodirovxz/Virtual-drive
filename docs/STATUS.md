# Holat

Hozirgi faza: **Phase 2**, reja: [plans/phase-2.md](plans/phase-2.md).

| Phase 2 bosqichi | Holat |
| --- | --- |
| M1 mashina fizikasi, uch mashina | `main` da (pull request #13) |
| Xarita: Katak mahalla, ulangan uylar, trassa to'sig'i | `main` da (pull request #14) |
| M2 brauzerda haydash | `main` da (pull request #15) |
| M2b batafsil mashinalar, rang tanlash | `main` da (pull request #16, #17, #18) |
| M2c o'yin oldidan menyu | `main` da (pull request #19) |
| Yorug'lik 1: osmon, quyosh, kunduz, shom, tun | `main` da (pull request #20) |
| Yorug'lik 2: uch qatlamli soya va AO | `main` da (pull request #21) |
| Yorug'lik 3: ko'cha chiroqlari, derazalar, faralar | `main` da (pull request #22) |
| Ob-havo 1: bulut, tuman, chang, yomg'ir, qor, sirpanchiq yo'l | `main` da (pull request #23) |
| Ob-havo 2: soat, fasl, chiroq o'chishi | `main` da (pull request #24) |
| Ob-havo 3: zapravkalar va navbat | Yangi xarita va mashinalardan keyin |
| M2d haydash ekrani: ko'cha nomi, yoqilg'i, tezlik belgisi, chiroq, burilish, signal | `main` da (pull request #25) |
| M3 odam: yurish, yugurish, sakrash, mashinaga o'tirish va tushish | `main` da (pull request #26) |
| M4 ovoz: motor, shina, shamol, yomg'ir, qadam, signal | Tayyor (pull request #27) |
| M5 sozlamalar va sensor | Keyin |

## Phase 1

Reja: [plans/phase-1.md](plans/phase-1.md).

| Bosqich | Holat |
| --- | --- |
| M1 ma'lumot hisoboti | `main` da (pull request #6): [reports/yangiyol.md](../reports/yangiyol.md). Egasi siljitilgan hududni tanladi |
| M2 toza ma'lumot, relyef, yo'l grafi | `main` da (pull request #7) |
| M3 yo'l geometriyasi | `main` da (pull request #8) |
| M4 binolar, daraxtlar, jihozlar | `main` da (pull request #9). Egasi 12 joy nomini berdi, rasmlarni ko'rib tasdiqlashi kerak |
| M5 tile'lar, LOD, collision, detallar | `main` da (pull request #10) |
| M5b 2020-2026 yilgi suratlarga moslash, temir yo'l | `main` da (pull request #11) |
| M6 klientda oqim bilan yuklash, xaritadagi fizika | `main` da (pull request #12) |

Egasining qarori (2027-01-01): hozircha faqat veb, telefon uchun alohida versiya yo'q. Telefon FPS o'lchovi kutilmaydi.

## Egasining keyingi fazalar uchun istaklari

O'yin boshlanishidan oldingi ekran (2027-01-01 da so'ralgan, Phase 3 ga mos keladi):

- Sozlamalar: o'yinga kirishdan oldin o'zgartirsa bo'ladi.
- Akkauntga kirish: hozircha Google akkaunt yoki elektron pochta orqali. Phase 3 da mehmon akkaunt va uni yo'qotishsiz haqiqiy akkauntga aylantirish bor.
- "Davom ettirish": o'yinchi oxirgi to'xtagan joyidan boshlaydi. Phase 3 matnida bu yozilmagan, rejaga qo'shilishi kerak:
  joy, yo'nalish va mashina serverda saqlanadi.

Mashinalar (2027-01-02): egasi "real modellardan olish kerak" dedi. Real marka, logotip va taniladigan nusxa 3-qoidaga
zid. Internetdagi CC0 modellar multfilmga o'xshash, pullik brendsiz modellarni esa ochiq repoga qo'yib bo'lmaydi. Hozircha
o'z shaklimiz batafsilroq qilinadi.
Egasi namuna sifatida boshqa o'yinning bosh sahifasi va menyusini ko'rsatdi. Undan faqat g'oya olinadi, rasm, model,
nom, logotip yoki sahifa dizayni ko'chirilmaydi:

- Mashinalar: silliq kuzov, panjara, faralar ichi, eshik choklari, quyma disk, bo'yoq rangini tanlash, 360 daraja aylantirish.
- O'yin oldidan menyu: mashina sahnada turadi, yonida garaj, sozlamalar (ovoz, grafika, til), joy tanlash va katta
  "Davom etish" tugmasi. Akkaunt Phase 3 da ulanadi, ungacha oxirgi joy brauzerning o'zida saqlanadi.
- Haydash ekrani: ko'cha nomi, yoqilg'i, yirik tezlik raqami, tezlik chegarasi belgisi, chiroq, burilish va signal
  tugmalari, tun va qish ko'rinishi.

Shahar hayoti va ob-havo (2027-01-02 da so'ralgan, reja tasdiqlangan):

- Ob-havo o'zgarib turadi: quyosh, tuman, chang, yomg'ir, qor va boshqalar.
- Qishda chiroqlar tez-tez o'chadi: ko'cha chiroqlari va derazalar o'chib, keyin yana yonadi.
- Qishda metan zapravkalari kunduzi yopiq, 00:00-04:00 da ochiq, navbat juda uzun. Benzin uchun ham kun bo'yi navbat bor.
  Buning uchun o'yin soati, fasl va yoqilg'i kerak. To'lov Phase 3 da.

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
