# Phase 1 rejasi: Yangiyo'l xaritasi

Holat: **tasdiqlangan** (2027-01-01). M1 natijasi: [reports/yangiyol.md](../../reports/yangiyol.md).

Egasining qarori (2027-01-01): hozir ustuvor maqsad veb, telefon uchun alohida versiya keyinga qoldirildi. Telefon
byudjetlari CLAUDE.md da o'zgarmaydi va hisoblab boriladi, lekin haqiqiy telefonda o'lchanmagan.

## Bosqichlar

Har biri alohida branch va pull request.

| № | Natija | Qanday tekshiriladi |
| --- | --- | --- |
| M1 | Yuklab olish va `reports/yangiyol.md` ma'lumot hisoboti. **Shu yerda to'xtab, hisobotni ko'rsataman** | pytest, raqamlarni OSM bilan solishtirish |
| M2 | Tozalash, koordinatalar, bino balandligi, relyef, yo'l grafi | Chorraha, aylanma, ko'prik va hovli uchun kichik fixture'lar |
| M3 | Yo'l, trotuar, bordyur, chorraha va chiziqlar geometriyasi | 20 chorraha OSM bilan 1 m aniqlikda |
| M4 | Binolar (8 uslub), daraxtlar, ko'cha jihozlari | Skrinshotlar, egasi aytgan 10 joy |
| M5 | 500 m tile'lar, LOD, collision, siqish, `manifest.json` | Ikki marta yig'ish bir xil xesh beradi |
| M5b | 2020-2026 yilgi suratlarga moslash, temir yo'l izlari | Skrinshotlar suratlar bilan yonma-yon |
| M6 | Klientda oqim bilan yuklash, minixarita, debug ko'rinish, OSM, Overture va Copernicus yozuvlari | Xarita bo'ylab uchish, xotira 5% ichida qaytadi, bench |

## Hudud: siljitildi (egasi tanladi, 2027-01-01)

OSM'dan 2027-01-01 da olingan sonlar. Bino sonlari M1 da tuzatilgan: dastlabki so'rov ba'zilarini ikki marta sanagan. Ikkala hududning o'lchami bir xil:

| Hudud (g'arb, janub, sharq, shimol) | OSM binolari | Do'kon va muassasalar |
| --- | --- | --- |
| Dastlabki: 69.017, 41.090, 69.077, 41.135 | 3889 | 441 |
| **Tanlangan: 69.031, 41.090, 69.091, 41.135** | 7775 | 487 |

Shahar markazi (41.1196, 69.0568) ikkalasida ham bor, lekin dastlabkisida u sharqiy chetga yaqin.
Farqning bir qismi OSM'da g'arb tomon kam chizilganidan bo'lishi mumkin. Shuning uchun M1 hisoboti ikkala
hududni Overture binolari bilan ham sanadi, tanlov shundan keyin qilindi.

## Ma'lumot manbalari

| Manba | Holat | Litsenziya |
| --- | --- | --- |
| Geofabrik Uzbekistan `.osm.pbf` | Ochiq, 127 MB | ODbL |
| Overture Maps binolari | Yuklandi, 5 MB, 2026-12-16.0 | ODbL |
| Copernicus GLO-30, N41 E069 | Ochiq, 41 MB | Bepul, o'yinda ikkita matn ko'rsatilishi shart (`assets-src/LICENSES.md`) |

Yuklangan fayllar repo'ga kirmaydi. Ularning URL, sana va xeshi yoziladi, litsenziyasi `assets-src/LICENSES.md` ga tushadi.

## Hozirdan ma'lum kamchiliklar (dastlabki hudud)

- 3889 binodan faqat 2 tasida balandlik, 330 tasida qavat soni bor. Qolgan ~91% taxmin qilinadi.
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
| Telefon byudjeti hali o'lchanmagan | Bench har bosqichda. Telefonda o'lchash keyinga qoldirildi |

## M3 da qabul qilingan qarorlar

- OSM'da bu hududda yo'l kengligi umuman yo'q. Katta yo'llar kengligi `rules/roads.json` dan, kichik ko'chalarniki
  binolar orasidagi bo'shliqdan olinadi (3,5 m dan tor emas).
- Ko'prik balandligi OSM'da yo'q. U ostidan nima o'tishiga qarab hisoblanadi: temir yo'l ustida 6,5 m, yo'l ustida 5 m.
- Temir yo'l ko'prik balandligiga ta'sir qiladi. Izlarning o'zi M5b da chizildi.
- M4 uchun qolgani: 552 bino konturi yo'lga 2 m² dan ko'p kirib turibdi, ular kesiladi yoki tashlanadi.

## M4 da qabul qilingan qarorlar

- Bino turi avval OSM belgisidan, keyin u yerdagi do'kon, maktab, bozor yoki sanoat hududidan, oxirida maydonidan olinadi.
- Teksturalar va modellarni kod chizadi. Begona asset ishlatilmagan, yozuv va logotip yo'q.
- Har bir tekstura bitta qavat va bitta deraza kengligida takrorlanadi (texture array), shuning uchun devor kam uchburchak oladi.
- OSM'da hovli devori deyarli yo'q (9 ta). Mahalla ko'chalarida uylar oldiga devor va darvoza taxminan qo'yiladi.
- Eng zich tile LOD'siz 107 828 uchburchak. Telefon byudjeti ko'rinishda 400 ming, demak M5 dagi LOD shart.
- Yer hozircha bir xil yashil. Hovli, dala va maydon rangi M5 da yer materiali bilan qo'shiladi.

## M5 da qabul qilingan qarorlar

- Har tile uch xil aniqlikda: to'liq, yengil va uzoq. To'liq va yengil tile 250 m li to'rt bo'lakka bo'lingan, shunda
  ekranga kirmagan bo'lak chizilmaydi.
- Siqish uchun `meshoptimizer` va `ktx2-encoder` tanlandi. Ikkalasi WASM, shuning uchun Windows va Linux'da alohida
  dastur o'rnatilmaydi. Ular `tools/mapgen/pack` da, versiyasi qotirilgan.
- To'qnashuv shakli o'zimizning kichik formatda, chunki uni Rust server ham o'qiydi.
- Detallar (eshik, balkon, konditsioner, gaz quvuri, yamoq, lyuk, sim, belgi) OSM'da yo'q, hammasi taxmin. Ular faqat
  to'liq tile'da bor, joyi bino yoki yo'l raqamidan olinadi va har yig'ishda bir xil chiqadi.
- Plaster, g'isht, asfalt va yer teksturalari Poly Haven'dan (CC0), manbasi `assets-src/LICENSES.md` da.
- Ko'rinishni o'xshatish uchun Wikimedia Commons'dagi Yangiyo'l suratlariga faqat qaraldi, hech biri repo'ga yoki
  teksturaga kirmagan. Ulardan olingani: tanasi oqlangan daraxtlar, qarag'aylar, sariq g'isht va cho'qqi ravoqli eski
  binolar, sariq va ko'k bozor soyabonlari, jigarrang va to'q qizil tomlar.

## M5b da qabul qilingan qarorlar

- Shahar va tuman hokimiyatlarining ochiq Telegram kanallaridagi hamda Wikimedia Commons'dagi 2020-2026 yilgi suratlar
  ko'rildi. Ularga faqat qaraldi, hech biri repo'ga yoki teksturaga kirmagan.
- Suratlardan olingani: bo'yalmagan sement uylar, yog'och rangli panjarali derazalar, shlakoblok va sariq g'isht
  devorlar, naqshli darvozalar, devor ustidan ko'tarilgan gaz quvuri, ko'cha bo'yidagi beton ariqlar, chang yo'l cheti,
  ta'mirlangan oq ko'p qavatli uylar, rastali katta bozor zali, quruqroq o't.
- Ariq OSM'da yo'q, shuning uchun kichik ko'chalarning taxminan yarmiga taxminan qo'yiladi.
- Temir yo'l OSM chiziqlaridan: shag'al, shpal, rels, elektrlashtirilgan yo'lda ustun va sim. Kesishmada mashina rels
  ustidan o'tadi. Shag'al to'qnashuv shakliga ham kiradi.
- Egasi aytgan joylar tekshirildi: iqtisodiyot kolleji M34 yonida (OSM w1447049869), beton zavod sanoat hududida, Katak
  mahalla uylari xaritada bor. Dehqon bozori deganda yangi bozor nazarda tutilgan.

## M6 da qabul qilingan qarorlar

- Tile fayllari worker'larda ochiladi. Yuklash tartibi: qattiq yer, keyin uzoq, yengil va to'liq ko'rinish. Kamera qayerga
  ketayotgani 4 soniya oldindan hisobga olinadi. Qo'pol tile faqat yaxshirog'i tayyor bo'lganda almashadi, shuning uchun
  teshik ko'rinmaydi.
- Fizika ham xaritadan: `collision.bin` Rapier'ga yuklanadi, har qoplamaning ishqalanishi `packages/content/surfaces.json`
  da. Bitta tile 10-30 ms olgani uchun kadrlarga bo'lib quriladi. Yeri hali kelmagan jism joyida kutadi.
- Rapier nuri yer to'rining aynan chizig'iga tushsa, yerni ko'rmaydi. `height_below` ikkinchi nur bilan buni yopadi;
  Phase 2 da g'ildirak nurlari ham shuni hisobga olishi kerak.
- three.js ning umumiy glTF o'quvchisi har burchakni uch marta yuklardi, shuning uchun o'zimizning kichik o'quvchi bor.
- Brauzer testlari haqiqiy xarita o'rniga `tests/make_demo.py` yasagan kichik shaharda ishlaydi.

## Keyingi fazalar uchun

- Shahar markazidagi soat minorasi (Kurant, OSM tuguni 4464519000) shaharning eng taniqli belgisi. Qo'lda yasaladigan
  modellar Phase 1 ga kirmaydi, shuning uchun u taniqli joylar ro'yxatiga birinchi nomzod.
- Katta yo'l chetidagi beton to'siqlar va o'rtadagi metall to'siq suratlarda bor, xaritada hali yo'q.

## Egasidan kerak

1. 12 joyning rasmini ko'rib, tanish yoki notanishligini aytish.
2. "Oq tepa lavash" joyi taxmin qilingan, o'n ikkita avtomoykadan qaysi biri kerakligi ham noma'lum.
