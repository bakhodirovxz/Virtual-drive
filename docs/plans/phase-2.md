# Phase 2 rejasi: haydash va yurish

Holat: M1-M4 bajarildi, M5 navbatda. Egasi 2027-01-01 da "so'ramasdan birlashtirib davom etaver" dedi, shuning uchun ish
alohida tasdiq kutmasdan boshlandi. E'tiroz bo'lsa, reja o'zgaradi. To'liq talablar: [PROMPTS.md](../PROMPTS.md), Phase 2.

Maqsad: o'yinchi mashinaga yurib boradi, o'tiradi, Yangiyo'l bo'ylab haydaydi, to'xtatadi va tushadi. Veb ustuvor:
klaviatura va gamepad birinchi, telefon boshqaruvi oxirgi bosqichda.

## Bosqichlar

| № | Natija | Qanday tekshiriladi |
| --- | --- | --- |
| M1 | Mashina fizikasi `crates/sim` da: g'ildirak nurlari, prujina, shina tutishi, motor, uzatma, tormoz. Uch mashina JSON'da | 0-100, 100-0, eng katta tezlik va burilish doirasi JSON'dagi oraliqda. Tasodifiy buyruqlar cheksiz tezlik bermaydi |
| M2 | Brauzerda haydash: klaviatura, gamepad, orqadan va kapotdan kamera, uch mashinaning o'z shakli | Bot yo'l grafi bo'ylab 10 daqiqa haydaydi: yerdan tushib ketmaydi, ag'darilmaydi |
| M3 | Odam: yurish, yugurish, sakrash, bordyur, mashinaga chiqish va tushish, animatsiya | Devor ichiga tushmaslik testi |
| M4 | Ovoz: motor, shina, shamol, signal, qadam | Faqat foydalanuvchi bosgandan keyin boshlanadi |
| M5 | Tugmalarni almashtirish, harakatni kamaytirish sozlamasi, sensorli boshqaruv | 844x390 da yo'l yopilmaydi, fokus yo'qolsa tugma qotib qolmaydi |

## Xavflar

| Xavf | Chora |
| --- | --- |
| Boshqaruv "yoqimli" ekanini test o'lchay olmaydi | M2 dan keyin egasi haydab ko'radi, sonlar JSON'da qayta yig'ishsiz o'zgaradi |
| Rapier nuri yer to'rining chizig'iga tushsa yerni ko'rmaydi | G'ildirak nurlari uchun M1 da alohida test |
| WASM hajmi chegaradan atigi 13 kB past edi | M1 da kamaydi: brauzer yig'imida kichik funksiyalar kamroq ko'chiriladi, 970/1000 kB. Mashinalar hisobi 2% sekinroq |
| Bir necha mashina va tile tartibi determinizmni buzishi mumkin | Mavjud xesh testlari mashinalar bilan kengayadi |

## M1 natijasi

Quruq tekis asfaltda test o'lchagan sonlar. Ruxsat etilgan oraliq har mashinaning JSON faylida, `expected` bo'limida.

| | Chaqmoq | Karvon | Zumrad |
| --- | --- | --- | --- |
| Tuzilishi | kichik xetchbek, old g'ildirak tortadi | sedan, orqa g'ildirak tortadi | mini-furgon, orqa g'ildirak tortadi |
| 0-100 km/soat | 12,1 s | 11,8 s | 22,5 s |
| 100 dan to'xtash | 40,8 m | 40,2 m | 47,2 m |
| Eng katta tezlik | 171 km/soat | 193 km/soat | 132 km/soat |
| Burilish doirasi | 9,5 m | 10,4 m | 8,7 m |

Sonlarni ko'rish: `cargo run --release -p sim --example car_numbers`.

## M2 natijasi

O'yin endi mashina bilan eng yaqin yo'l bo'lagida ochiladi. `?at=` va `?tour=` avvalgidek erkin kamera bilan ochiladi.

| Amal | Klaviatura | Gamepad |
| --- | --- | --- |
| Gaz, tormoz va orqaga, burish | WASD yoki strelkalar | triggerlar, chap stik |
| Qo'l tormozi | probel | pastki tugma |
| Kamera: orqadan, kapotdan, erkin | C | o'ng stikni bosish |
| Mashinadan tushish va o'tirish | F | yuqori tugma |
| Yo'lga qaytish (mashina tuzaladi) | R | View |
| Boshqa mashina | V | o'ng tugma |
| Bo'yoq rangi | B | chap tugma |
| Menyu | Esc | Start |
| Chapga va o'ngga burilish chirog'i | Q va E | LB va RB |
| Avariya chirog'i | X | xoch pastga |
| Faralar | L | xoch yuqoriga |
| Ovozli signal (bosib turilganda) | H | chap stikni bosish |

- Haydash ekrani: ko'cha nomi, tezlik chegarasi belgisi, tezlik (chegaradan oshsa qizil), uzatma, dvigatel aylanishi,
  yoqilg'i (15% dan kam qolsa sariq). Ko'cha nomi va belgidagi tezlik OpenStreetMap dan. Belgisi yozilmagan ko'chada
  qoida bo'yicha shaharda 60, hovlida 20 km/soat. Bu sonlar va kirillcha nomlarning o'zbekchasi:
  [streets.json](../../packages/content/streets.json).
- Burilish chirog'i burilish tugagach o'zi o'chadi. Faralar qorong'ida va tumanda o'zi yonadi, haydovchi esa ularni
  istalgan payt yoqib o'chira oladi. "Yo'lga" tugmasi va mashina almashtirish hozircha bakni to'ldiradi, chunki
  zapravka hali yo'q.

- Boshqaruv va kamera sonlari: [driving.json](../../packages/content/driving.json). Mashina fayli `pnpm dev` paytida
  saqlansa, mashina o'yinni qayta ochmasdan o'zgaradi.
- Kuzov shakli har mashinaning JSON faylidagi o'lcham va `look` bo'limidan chiziladi. Real marka nusxasi emas.
  Silliq kuzov, faralar, panjara, tumanga qarshi chiroq, eshik choklari, tutqich, oyna, oyna tozalagich va quyma disk bor.
  Kompyuterda oyna shaffof: haydovchi, o'rindiqlar, panel va rul ko'rinadi, orqa oynalar to'qroq. Faralar kuzovga
  botirilgan: ichida reflektor va linza, ustida shisha bor. Bo'yoq, xrom va oyna osmon va ko'chani aks ettiradi.
  Davlat raqami o'ylab topilgan, `look.plate` da.
  Tormoz va orqaga yurish chiroqlari yonadi. Ranglar ro'yxati `look.colours` da.
- Kompyuterda bitta mashina 18 000 uchburchakdan kam, telefon uchun yengil shakli 4 000 dan kam, test buni tekshiradi.
  Ko'chada ko'p mashina paydo bo'lganda uzoqdagilari yengil shaklda chizilishi kerak.
- Haqiqiy yo'llardagi bot: `cargo run --release -p sim --example drive_roads -- tools/mapgen/data/build/yangiyol 10`

- O'yin menyu bilan ochiladi: mashina ko'chada turadi, yonida garaj (mashina va rang), joy, grafika va "Boshlash" yoki
  "Davom etish" tugmasi. `?at=`, `?tour=` va `?scene=` menyusiz ochiladi. Joylar [places.json](../../packages/content/places.json) da.
- Oxirgi mashina, rang va joy brauzerning o'zida (`localStorage`) saqlanadi va Phase 3 da serverga ko'chadi. Mashina
  saqlangan nuqtaga eng yaqin yo'l bo'lagida paydo bo'ladi.
- Vaqt: kunduz (15:00), shom (19:00), tun. Quyosh o'rni Yangiyo'l kengligi va 20 may bo'yicha hisoblanadi, oy o'ylab
  topilgan. Osmon, bulut, tuman va aks bitta joydan chiziladi: [sky.ts](../../apps/client/src/engine/sky.ts), ranglari
  [daytime.ts](../../apps/client/src/engine/daytime.ts) da. Sinash uchun `?time=dusk` yozsa ham bo'ladi.
- Soya uch qatlamli: 16, 60 va 240 metrgacha. Uzoqdagisi har to'rtinchi kadrda yangilanadi. Burchaklar va mashina osti
  [shade.ts](../../apps/client/src/engine/shade.ts) da qorayadi. Ikkalasi faqat "Yuqori" grafikada.
- Tunda eng yaqin 8 ko'cha chirog'i ("O'rtacha" da 3) atrofini yoritadi, uzoqdagilarining yorug'i yo'lga chizib
  qo'yiladi: [night.ts](../../apps/client/src/engine/night.ts). three.js ning o'z chiroqlari bilan kadr 28 ms edi, shuning
  uchun hisob o'zimizniki va yaltirashsiz. Chiroqlar soya tashlamaydi. Mashinaning ikki farasi bitta haqiqiy chiroq.
  Derazalarning bir qismi yonadi, qaysilari ekani devordagi o'rniga bog'liq va o'zgarmaydi.
- Ob-havo: quyosh, bulut, tuman, chang, yomg'ir, qor: [weather.ts](../../apps/client/src/engine/weather.ts). "O'zgaruvchan"
  tanlansa, har 2-5 daqiqada sekin almashadi. Yo'l asta ho'llanadi yoki oqaradi va keyin quriydi, g'ildirak
  [surfaces.json](../../packages/content/surfaces.json) dagi ho'l yoki qorli yo'l qiymatini oladi. Sinash: `?weather=rain`.
  Hozir ob-havoni brauzer tanlaydi, ko'p o'yinchili o'yinda buni server hal qiladi.
- Soat: "O'tib turadi" da bir kun 48 daqiqa: [life.json](../../packages/content/life.json). Quyosh yo'li faslga bog'liq,
  qishda erta botadi. Kechasi derazalar birin-ketin o'chadi. Fasl boshida bugungi sanadan olinadi.
- Fasllar: kuzda barglar sarg'ayadi, qishda daraxtlar yalang'och, maysa quruq. Qor faqat qishda o'zi yog'adi.
- Chiroq o'chishi: qishda har 3-7 daqiqada yaqin atrofda 450 m radiusda 1-3 daqiqaga:
  [power-cuts.ts](../../apps/client/src/engine/power-cuts.ts). Faralar yonib turadi, ayrim derazalarda xira sham.
  Sinash: `?time=running&hour=17.5&season=winter&dark`.
- Grafika: "Yuqori" soyali va to'liq masofali, "O'rtacha" telefon masofalarida va soyasiz, "Past" bundan tashqari kam pikselli.
- FPS paneli va "Balandlik manbasi" endi faqat `?debug` bilan ko'rinadi, `?scene=bench` da doim ko'rinadi.
- Mashina almashganda yoki yo'lga qaytganda bosib turilgan gaz unutiladi. Ilgari yangi mashina o'zi yurib ketardi.

Hali yo'q: sensorli boshqaruv va tugmalarni almashtirish (M5), salon ichidan ko'rinish.

## M3 natijasi

| Piyoda | Klaviatura | Gamepad |
| --- | --- | --- |
| Yurish | WASD yoki strelkalar | chap stik |
| Yugurish | Shift | o'ng trigger |
| Sakrash | probel | pastki tugma |
| Qarash | sichqonchani bosib sudrash | o'ng stik |
| Mashinani yoniga chaqirish | R | View |

- Odam ham simulyatsiyaning qismi: [walker.rs](../../crates/sim/src/walker.rs). O'lcham va tezliklar
  [walker.json](../../packages/content/walker.json), kamera [walking.json](../../packages/content/walking.json) da.
- Mashinadan faqat to'xtaganda va yonida bo'sh joy bo'lsa tushadi. Chap eshik yopiq bo'lsa, o'ng tomondan chiqadi.
  Ikkalasida ham joy bo'lmasa, ekranda sababi yoziladi.
- Odam shakli va harakatlari kodda yasalgan, tashqi model yo'q: [person/](../../apps/client/src/engine/person/).
- O'yin piyoda yopilsa, keyingi safar odam ham, mashina ham o'sha joyda bo'ladi.
- Uzoqda qolgan mashinaning yeri xotiradan chiqadi. O'yinchi qaytganda mashina eng yaqin yo'l bo'lagida turadi.

Hali yo'q: eshikning ochilishi, boshqa odamlar, kiyim tanlash.

## M4 natijasi

- Hamma ovoz brauzerda hisoblab yasaladi, yozib olingan fayl yo'q. Shuning uchun yuklash hajmi va litsenziya masalasi ham
  yo'q. Balandlik va tonlar [sounds.json](../../packages/content/sounds.json) da.
- Mashina: motor (aylanish va gazga qarab), havo so'rish, g'ildirak shovqini, o't va shag'al, shina chiyillashi, ho'l
  yo'l, shamol, zarba, burilish chirog'i chiqillashi, signal, eshik.
- Piyoda: qadam va sakrashdan tushish asfaltda, o'tda, shag'alda, qorda va ho'l yerda har xil eshitiladi.
- Ob-havo: yomg'ir, mashina tomiga urilishi, chang va qor shamoli.
- Ovoz faqat birinchi bosishdan keyin boshlanadi, sahifa yashirilsa to'xtaydi. Menyuda "Ovoz": o'chiq, past, oddiy.
- Kod: [sound/](../../apps/client/src/engine/sound/). `levels.ts` nima qancha baland ekanini hisoblaydi, `sound-board.ts` chaladi.

Hali yo'q: uch mashinaning o'z motor tovushi, tashqaridan eshitiladigan mashina, uylardan qaytgan aks sado.

## Ochiq savol

Egasi o'yindan oldingi sozlamalar, akkauntga kirish va to'xtagan joydan davom ettirishni so'radi. Bular Phase 3 ga
mos (baza va server kerak). Taklif: Phase 2 ni avval tugatish, chunki saqlanadigan narsa (joy, mashina) shu yerda paydo
bo'ladi.
