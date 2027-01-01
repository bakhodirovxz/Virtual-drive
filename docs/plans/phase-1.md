# Phase 1 rejasi: Yangiyo'l xaritasi

Holat: **egasining tasdig'i kutilmoqda** (2027-01-01). Kod hali yozilmagan.

Phase 0 dan qolgani: egasi bitta Android va bitta iPhone'da FPS o'lchashi kerak ([phone-fps.md](../phone-fps.md)).
Bu raqamlar tile'lar qanchalik og'ir bo'lishi mumkinligini belgilaydi, shuning uchun M3 dan oldin kerak.

## Bosqichlar

Har biri alohida branch va pull request.

| № | Natija | Qanday tekshiriladi |
| --- | --- | --- |
| M1 | Yuklab olish va `reports/yangiyol.md` ma'lumot hisoboti. **Shu yerda to'xtab, hisobotni ko'rsataman** | pytest, raqamlarni OSM bilan solishtirish |
| M2 | Tozalash, koordinatalar, bino balandligi, relyef, yo'l grafi | Chorraha, aylanma, ko'prik va hovli uchun kichik fixture'lar |
| M3 | Yo'l, trotuar, bordyur, chorraha va chiziqlar geometriyasi | 20 chorraha OSM bilan 1 m aniqlikda |
| M4 | Binolar (8 uslub), daraxtlar, ko'cha jihozlari | Skrinshotlar, egasi aytgan 10 joy |
| M5 | 500 m tile'lar, LOD, collision, siqish, `manifest.json` | Ikki marta yig'ish bir xil xesh beradi |
| M6 | Klientda oqim bilan yuklash, minixarita, debug ko'rinish, OSM va Overture yozuvi | Xarita bo'ylab uchish, xotira 5% ichida qaytadi, bench |

## Hudud: siljitishni taklif qilaman

OSM'dan 2027-01-01 da olingan sonlar. Ikkala hududning o'lchami bir xil:

| Hudud (g'arb, janub, sharq, shimol) | OSM binolari | Do'kon va muassasalar |
| --- | --- | --- |
| Hozirgi: 69.017, 41.090, 69.077, 41.135 | 3979 | 441 |
| **Taklif: 69.031, 41.090, 69.091, 41.135** | 7870 | 487 |

Shahar markazi (41.1196, 69.0568) ikkalasida ham bor, lekin hozirgisida u sharqiy chetga yaqin.
Farqning bir qismi OSM'da g'arb tomon kam chizilganidan bo'lishi mumkin. Shuning uchun M1 hisoboti ikkala
hududni Overture binolari bilan ham sanaydi, yakuniy tanlov shundan keyin.

## Ma'lumot manbalari

| Manba | Holat | Litsenziya |
| --- | --- | --- |
| Geofabrik Uzbekistan `.osm.pbf` | Ochiq, 127 MB | ODbL |
| Overture Maps binolari | Katalog ochiq, binolar hali yuklanmagan | M1 da tekshiriladi |
| Copernicus GLO-30, N41 E069 | Ochiq, 41 MB | M1 da tekshiriladi |

Yuklangan fayllar repo'ga kirmaydi. Ularning URL, sana va xeshi yoziladi, litsenziyasi `assets-src/LICENSES.md` ga tushadi.

## Hozirdan ma'lum kamchiliklar (hozirgi hudud)

- 3979 binodan faqat 2 tasida balandlik, 341 tasida qavat soni bor. Qolgan ~91% taxmin qilinadi.
- 990 ta avtomobil yo'li bo'lagidan 22 tasida polosa soni, 79 tasida tezlik chegarasi bor.

Demak, tanish ko'rinish uchun bino turi bo'yicha taxmin qoidalari va egasining ko'zi muhim bo'ladi.

## Kutubxonalar

osmium 4.4.0, overturemaps 2.2.1, geopandas 1.2.1, shapely 2.2.0, pyproj 3.8.0, rasterio 1.5.2, numpy 2.6.0,
trimesh 5.2.6. Hammasida Python 3.13 va Windows uchun tayyor paket bor (PyPI). Hujjatlari har bosqichda o'qiladi.
Meshopt va KTX2 uchun alohida dasturlar kerak bo'ladi, ular M5 da tanlanadi.

## Xavflar

| Xavf | Chora |
| --- | --- |
| Balandlik ma'lumoti 30 m, tom va daraxtlar aralashgan | Binolar ostini tozalash, yo'l bo'ylab silliqlash, nishabni cheklash |
| Chorraha geometriyasi fazaning eng qiyin qismi | Alohida bosqich (M3), fixture testlari, tepadan solishtirish |
| Natija har kompyuterda bir xil chiqmasligi | Versiyalarni qotirish, tartiblash, koordinatalarni yaxlitlash; xesh CI'da |
| Telefon byudjeti hali o'lchanmagan | Bench har bosqichda, telefon natijasi M3 gacha |

## Egasidan kerak

1. Taniqli 10 joy nomi (M4 gacha).
2. Telefonlarda FPS (M3 gacha).
