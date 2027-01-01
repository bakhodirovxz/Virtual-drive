# Phase 2 rejasi: haydash va yurish

Holat: M1 bajarildi, M2 navbatda. Egasi 2027-01-01 da "so'ramasdan birlashtirib davom etaver" dedi, shuning uchun ish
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

Hali yo'q: mashina brauzerda ko'rinmaydi va haydalmaydi (M2), haqiqiy shahar yo'llarida bot sinovi ham M2 da.

## Ochiq savol

Egasi o'yindan oldingi sozlamalar, akkauntga kirish va to'xtagan joydan davom ettirishni so'radi. Bular Phase 3 ga
mos (baza va server kerak). Taklif: Phase 2 ni avval tugatish, chunki saqlanadigan narsa (joy, mashina) shu yerda paydo
bo'ladi.
