# Kordon P2P (Socialess_Social)

**Kordon P2P**, merkezi bir sunucuya ihtiyaç duymadan çalışan, **anahtar korumalı**, **uçtan uca şifreli** ve **yerel depolamalı (local-first)** bir P2P sosyal platform ve grup/DM sohbet masaüstü uygulamasıdır.

- **Backend / Ağ / Şifreleme:** Rust, **Tauri v2**, **Iroh 1.7** (QUIC + NAT delme + şifreli Relay)
- **Kriptografi:** `HMAC-SHA256` el sıkışma doğrulaması + `ChaCha20-Poly1305` AEAD şifreleme
- **Frontend:** React 19, TypeScript, Vite, `lucide-react` (koyu monochrome tema)
- **Repo:** https://github.com/catowic/Socialess_Social

---

## 1. Mimari Diyagram

```mermaid
flowchart LR
    UI["React + TypeScript (App.tsx, comment-thread.tsx)"] <-->|"Tauri IPC (invoke / emit)"| Core["Rust Çekirdeği (lib.rs)"]
    Core --> Storage["Yerel Depo (storage.rs -> ./depo/)"]
    Core --> Crypto["Şifreleme & HMAC (crypto.rs)"]
    Core --> Net["Iroh P2P Düğümü (network.rs)"]
    Net <-->|"QUIC / NAT Delme / N0 Relay (kordon-p2p/1.0)"| Peer["Diğer Kullanıcı Cihazları"]
    Peer <-->|"İsteğe Bağlı Şifreli Sync (kordon-sync/1.0)"| Srv["kordon-server (Headless Rust)"]
```

---

## 2. Proje Dizin Yapısı

```text
p2p-chat-rs/
├── .github/workflows/build.yml        # GitHub Actions: Windows .exe + kordon-server.exe derleme
├── .gitignore                         # depo/, server_depo/, target/, node_modules/, dist/ hariç
├── index.html                         # Vite giriş HTML
├── package.json                       # React / Vite / Tauri CLI bağımlılıkları
├── tsconfig.json
├── vite.config.ts                     # depo/ ve src-tauri/ watch hariç tutmaları
├── src/
│   ├── main.tsx                       # React root
│   ├── index.css                      # Koyu monochrome temel stiller (#0a0a0c)
│   ├── App.css                        # Tüm arayüz + monochrome tema stilleri
│   ├── App.tsx                        # Ana uygulama (sol ikon rayı, video, DM, profil, admin)
│   └── components/ui/
│       ├── comment-thread.tsx         # Zengin metinli Post & Bildiri akışı ve yanıt dalları
│       └── dashboard-sidebar.tsx      # Alternatif akordeon yan menü bileşeni (yedek)
└── src-tauri/
    ├── Cargo.toml                     # default-run = "kordon-p2p"
    ├── build.rs
    ├── tauri.conf.json
    ├── .taurignore                    # depo/ değişimlerinde tauri dev yeniden başlamasını önler
    ├── capabilities/default.json
    ├── icons/icon.ico
    └── src/
        ├── main.rs                    # Masaüstü giriş noktası
        ├── lib.rs                     # Tauri state, IPC komutları ve temiz kapanış
        ├── crypto.rs                  # Anahtar üretimi, HMAC-SHA256, ChaCha20-Poly1305
        ├── storage.rs                 # depo/ yönetimi, modeller, 100 MB parçalama
        ├── network.rs                 # Iroh 1.7 Endpoint, P2P senkronizasyon, davet bileti
        └── bin/
            └── kordon-server.rs       # Headless şifreli sync düğümü (kordon-sync/1.0)
```

---

## 3. Özellikler

### Arayüz & Tema
- **Minimal Sabit İkon Rayı (`64px`):** En solda açılıp kapanmayan, hover ile isim gösteren koyu monochrome ikon rayı (`#0a0a0c` / `#262626`).
  - En üstte **Profil Avatarınız** (çevrimiçi göstergesiyle); tıklandığında açılan menüden *Profilimi Gör*, *Profili Özelleştir*, *2. Cihaz Anahtarlama*, *TestBot Gönderi Yapsın*, *Kişisel Anahtarım* (göster/kopyala/acil değiştir) ve `depo/` yoluna erişilir.
  - **Ana Akış**, **Özel Mesajlar (DM)**, **Dashboard**, **Admin Paneli**, **Şifreli Gruplar**, **`+` (Grup Kur / Katıl)** ve en altta **Profil Ayarları**.
- **Sağ Üstte Statik Bildirim Zili:** Bildirim olmasa bile sağ üst köşede sabit durur. Takip ettiğiniz kişiler paylaşım yaptığında veya DM geldiğinde okunmamış sayaç güncellenir.

### Sosyal Platform (Ana Akış — 3 Sekme)
1. **Postlar & Bildiriler (`comment-thread.tsx`):**
   - **Post** veya vurgulu **Bildiri** (isteğe bağlı başlıklı) paylaşımı.
   - Zengin metin araç çubuğu ve işleyici: `**kalın**`, `*italik*`, `` `kod` ``, `@etiket` ve tıklanabilir bağlantılar; `Ctrl + Enter` ile gönderme.
   - **Resim ve GIF ekleme** (URL veya bilgisayardan dosya seçerek).
   - **Sıralama:** `En Yeni`, `En Eski`, `Popüler`.
   - **Filtre:** `Tümü`, `Bildiri`, `Yanıtsız`.
   - **Alt Yorum Zinciri:** Açılır-kapanır ince çizgili yanıt dalları; **yalnızca `admin`, `authorized` veya `comment` / `verified` yetkili kullanıcılar yorum yapabilir**.
   - **Beğeni / Dislike:** **Yalnızca onaylanmış (`admin`, `authorized`, `react` / `verified` yetkili) kullanıcılar** beğeni veya dislike atabilir; P2P ağına yayınlanır.
2. **Videolar (YouTube Tarzı):**
   - Video URL (`.mp4` / `.webm`) veya yerel dosya yolu ile paylaşım.
   - **10 Saniyelik Highlight Seçimi:** Yükleyen kişi başlangıç saniyesini belirler (`#t=başlangıç,bitiş`).
   - **100 MB Parçalı Sistem:** Yerel video dosyaları `depo/media/<media_id>/part_X.bin` olarak 100 MB parçalara bölünür; kullanıcılar yalnızca **İndir** dediğinde işaretlenir/indirilir.
3. **Takipleşme:**
   - Ağdaki tüm kullanıcılar, takipçi/takip sayıları, **Takip Et / Takiptesin**, **Profili Gör** ve **DM** kısayolları.

### Profil, Hover Kartı & Sabitleme (Pinleme)
- **Profil Özelleştirme:** Görünen ad, özel `@handle` kullanıcı ismi, bio, profil resmi ve banner (URL veya yerel dosya). Değişiklikler P2P eşlere yayınlanır.
- **Hover Profil Kartı:** Post veya videolardaki profil resminin üzerine gelindiğinde banner, avatar, bio, takip/takipçi sayısı, **DM**, **Takip Et** ve **Profili Gör** içeren açılır önizleme kartı gösterilir.
- **YouTube Tarzı Profil / Kanal Sayfası:** Geniş banner, avatar, `@handle`, rol rozeti, bio, istatistikler (Takipçi, Takip, Post, Video) ve kullanıcının videoları ile postları.
- **Sabitleme (Pinleme):** Yalnızca **profil sayfasında** (`authorized` / `admin` kullanıcılar için) aktiftir; ana akışta gösterilmez.

### Şifreli Gruplar & Birebir DM
- **Şifreli Gruplar:** Her grup oluşturulduğunda 256-bit (32 bayt) özel anahtar üretilir. Üyeler `krd1:...` davet biletiyle farklı Wi-Fi veya CGNAT ağlarından doğrudan katılabilir.
- **Özel Mesajlar (DM):** Kişi seçme çubuğu, Hover kartı veya Profil sayfası üzerinden 1'e 1 şifreli mesaj ve 100 MB parçalı video teklifi gönderilebilir.
- **Authorized `@TestBot`:** Açılışta otomatik oluşturulur; gönderi paylaşabilir ve DM'lere otomatik yanıt vererek özellikleri tek başınıza test etmenizi sağlar.

### Yönetim & 2 Cihazlı Hesap Anahtarlama
- **Dashboard (`admin` / `authorized`):** Post, video, bildiri, kullanıcı, şifreli grup ve denetim olayı sayıları + son aktiviteler.
- **Admin Paneli (`admin`):** Kullanıcı rolleri (`member`, `authorized`, `admin`) ve tekil yetki anahtarları (`post`, `video`, `bildiri`, `comment`, `react`, `moderate`, `view_dashboard`, `manage_roles`) yönetimi + tam denetim kaydı (`depo/audit.jsonl`).
- **Admin Rol Kilidi:** `admin` olan bir kullanıcı kendi rolünü düşüremez (arayüzde ve Rust backend'de engellidir).
- **2 Cihazlı Hesap Anahtarlama:** `krd-dev1:...` kodu üretilerek aynı hesap en fazla **2 cihazda** eşzamanlı kullanılabilir.

---

## 4. Güvenlik Modeli

| Katman | Yöntem |
| :--- | :--- |
| Taşıma | Iroh 1.7 QUIC (TLS 1.3 tabanlı, NAT delme + N0 şifreli relay) |
| Erişim Kontrolü | `HMAC-SHA256(group_key, "kordon-auth-v1\|" + group_id + "\|" + nonce + "\|" + sender_id)` |
| Mesaj Şifreleme | `ChaCha20-Poly1305` (rastgele 12 bayt nonce, `group_id` AAD) |
| Anahtar Yenileme | Grup anahtarı (`rotate_group_key`) ve acil kişisel anahtar (`rotate_personal_key`) |
| Port Kapanışı | Uygulama kapanırken (`RunEvent::Exit`) ve `kordon-server`'da `Ctrl+C` ile `endpoint.close().await` |

Geçerli grup anahtarına sahip olmayan rastgele bağlantılar el sıkışma aşamasında anında reddedilir.

---

## 5. Yerel `depo/` Klasörü Yapısı

Uygulama tüm verileri proje kökündeki `depo/` klasöründe tutar (Git'e gönderilmez):

```text
depo/
├── identity.json          # Kişisel kimlik, rol, bio, avatar, banner, linked_devices
├── users.json             # Ağdaki kullanıcılar, roller, yetkiler, takipçi/takip listeleri
├── groups.json            # Gruplar, 256-bit grup anahtarları ve bilinen eş adresleri
├── feed.jsonl             # Tüm post, bildiri, video ve yorum kayıtları
├── notifications.json     # Statik bildirim zili geçmişi
├── audit.jsonl            # Kim ne yaptı denetim kayıtları
├── chats/<group_id>.jsonl # Grup sohbet mesaj geçmişi
├── dms/<peer_id>.jsonl    # Birebir DM mesaj geçmişi
└── media/<media_id>/      # 100 MB parçalara bölünmüş videolar (part_0.bin, ...)
```

---

## 6. P2P Protokolü ve `kordon-server`

### Masaüstü Düğüm Protokolü (`ALPN = "kordon-p2p/1.0"`)
Her çift yönlü QUIC akışında `4 bayt big-endian uzunluk + JSON WirePacket` taşınır:
- `Handshake`: `group_id`, `sender_id`, `sender_name`, `sender_addr_json`, `nonce_hex`, `hmac_hex`
- `WireAction`:
  - `JoinPing`
  - `Message { msg_id, ciphertext_b64 }`
  - `FeedPublish { ciphertext_b64 }`
  - `ProfileUpdate { ciphertext_b64 }`
  - `FeedReaction { ciphertext_b64 }`
  - `DirectMessage { ciphertext_b64 }`

### Davet & Cihaz Kodları
- **Grup Davet Bileti (`krd1:<base64url>`):** `group_id`, `group_name`, `key_hex`, `host_node_id`, `host_name`, `host_addr`
- **2. Cihaz Kodu (`krd-dev1:<base64url>`):** `nickname`, `secret_key_hex`, `role`, `bio`, `avatar_url`, `banner_url`, `source_node_id`

### `kordon-server` (`ALPN = "kordon-sync/1.0"`)
Şifreli blob'ları kör olarak saklayıp geri verebilen (`SyncRequest::Push`, `SyncRequest::Pull`) hafif headless Rust düğümüdür. `server_depo/server.key` dosyasını kullanır ve `Ctrl+C` ile tüm portları kapatır.

---

## 7. Tauri IPC Komut Referansı (`src-tauri/src/lib.rs`)

| Kategori | Komutlar |
| :--- | :--- |
| Kimlik & Profil | `get_status`, `set_nickname`, `update_profile`, `rotate_personal_key`, `create_device_pairing_code`, `link_second_device` |
| Gruplar | `list_groups`, `create_group`, `rotate_group_key`, `get_invite_ticket`, `join_group_with_ticket`, `get_messages`, `send_message` |
| Akış & Video | `get_feed`, `publish_feed_item`, `react_feed_item`, `toggle_pin_feed_item`, `delete_feed_item`, `download_video_chunks` |
| DM | `get_dms`, `send_dm`, `download_dm_attachment` |
| Takip & Bildirim | `list_users`, `toggle_follow`, `get_notifications`, `mark_notifications_read` |
| Yönetim & Test | `set_user_role`, `get_audit_logs`, `get_dashboard_stats`, `trigger_test_bot_post` |

---

## 8. Kurulum, Çalıştırma ve Derleme (Windows)

### Gereksinimler
- **Node.js** (v20+ önerilir)
- **Rust** (`stable-x86_64-pc-windows-msvc`)
- **Visual Studio 2022 Build Tools / Community** (C++ Masaüstü Geliştirme — `vcvars64.bat`)

### Yerel Geliştirme (Test)
```bat
call "C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat"
cd C:\Users\catowic_\Documents\AI\p2p-chat-rs
npm install
npm run tauri dev
```

### Frontend & Rust Testleri
```bat
npm run build
cd src-tauri
cargo test
```

### Sunucu (`kordon-server`) Çalıştırma
```bat
cd src-tauri
cargo run --bin kordon-server
```

### `.exe` Üretme
```bat
npm run tauri build
```
Çıktılar `src-tauri/target/release/` altında oluşur (`kordon-p2p.exe`, `kordon-server.exe`).

---

## 9. GitHub Actions CI/CD

Her `main` push işleminde `.github/workflows/build.yml` otomatik çalışır:
1. `npm ci` & `npm run build`
2. `cargo test`
3. `cargo build --release --bin kordon-server`
4. `npm run tauri build -- --no-bundle`
5. `kordon-p2p.exe` ve `kordon-server.exe` dosyalarını **Actions → Artifacts → `kordon-p2p-windows`** olarak yükler.

---

## 10. Bilinen Eksikler ve Yol Haritası

- **Gerçek Ağ Üzerinden 100 MB Parça İndirme:** Yerel parçalama çalışıyor; ancak karşı cihazdan `part_X.bin` dosyalarını QUIC stream ile çeken ağ isteği (`ChunkRequest`/`ChunkResponse`) henüz bağlanmadı.
- **Takip & Yetki P2P Yayını:** Takip etme ve Admin Paneli yetki değişiklikleri henüz diğer cihazlara otomatik yayınlanmıyor.
- **Masaüstü `kordon-server` Bağlantı Kutusu:** `kordon-server` hazır; ancak masaüstü arayüzüne sunucu adresi girip otomatik çevrimdışı Push/Pull yapma akışı henüz eklenmedi.
- **Sonraki Planlar:** Kategorili arama & etiket filtreleme, Windows sistem bildirimleri & ses, mobil uygulama (iOS/Android) ve daha geniş entegrasyon testleri.

---

## Lisans

Bu depo [LICENSE](LICENSE) dosyasında belirtilen lisans altında dağıtılmaktadır.
