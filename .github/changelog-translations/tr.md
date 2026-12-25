# Bot release notes: tr

## [3.0.6] - 2026-12-25

### İyileştirmeler

- **Her yerde özel emojiler**: numaralı adımlar, ilerleme çubukları, fiyat okları ve kalan son varsayılan simgeler artık botun kendi çöl çizimlerini kullanıyor.
- **Resimli ve gömülü iletiler**: metinlerinde de özel emojiler kullanılıyor.

## [3.0.5] - 2026-12-24

### Eklendi

- İşlenmiş buz geri alımı: oyuncular Processed Ice'ı oyun içi borsada listeler, bot da satın alır. Solari borsadan toplanır. `ICE_BUYBACK_PRICE` ve `GAME_DATABASE_URL` ayarlanana kadar kapalıdır.
- Bot, Dune oyun veritabanına bağlandığında bir günlük satırı.

### Değiştirildi

- Artık her panelin kendi görseli var.

## [3.0.4] - 2026-12-23

### Değişiklikler

- `/chat feedback` her değerlendirmeyi veren kişi, soru, yanıt ve mesaj bağlantısıyla gösterir.
- `GUILD_ROLES_EMOJI` ayarlanmadıkça lonca rolleri kalkan emojisi olmadan `・Lonca Adı` şeklinde adlandırılır. Lonca sohbet kanalları emojiyi korur.
- Rol simgesi olan sunucularda lonca rollerine kendi simgesi verilir (rol renginde, loncanın baş harflerini taşıyan bir madalyon). Yetkililerin koyduğu simgeler korunur.
- Botun mesajlarda, düğmelerde ve menülerde gösterdiği her emoji artık kendi çöl temalı simgelerinden biridir ve bot ilk açıldığında uygulamaya yüklenir.

### Düzeltmeler

- Yanıtsız kalan bir `/duel` meydan okuması, süre dolar dolmaz panelini günceller.
- 3.0.3 sonrasında Solari, zindan ve PvP sıralamaları ile ticaret kuru paneli "not a recognized panel owned by this bot" hatasıyla güncellenmiyordu. Bot artık kendi emojilerini kullanan gönderilerini de tanıyor.
- Karşılama panelinde iki Çevir düğmesi görünüyordu; yalnızca panelin altındaki kaldı.
- Birkaç özellik Discord’dan aynı anda üye listesini isteyince açılışta görülen "Unable to verify existing members" hatası.
