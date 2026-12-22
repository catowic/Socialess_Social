<p align="center">
  <img src="./docs/assets/hero-banner.jpg" alt="Kordon P2P Banner" width="100%" />
</p>

<h1 align="center">Kordon P2P</h1>
<p align="center">
  <strong>Anahtar korumalı, uçtan uca şifreli, yerel depolamalı P2P gizli arkadaş twit grupları ve DM uygulaması</strong>
</p>

<p align="center">
  <a href="https://github.com/catowic/Socialess_Social/actions/workflows/build.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/catowic/Socialess_Social/build.yml?style=for-the-badge&label=Windows%20Build&color=18181b" alt="Build Status" />
  </a>
  <img src="https://img.shields.io/badge/Rust-stable-18181b?style=for-the-badge&logo=rust&logoColor=white" alt="Rust" />
  <img src="https://img.shields.io/badge/Tauri-v2-18181b?style=for-the-badge&logo=tauri&logoColor=white" alt="Tauri v2" />
  <img src="https://img.shields.io/badge/Iroh-1.7_QUIC-18181b?style=for-the-badge&color=27272a" alt="Iroh 1.7" />
  <img src="https://img.shields.io/badge/React-19-18181b?style=for-the-badge&logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/Crypto-ChaCha20--Poly1305-18181b?style=for-the-badge&color=0f766e" alt="ChaCha20-Poly1305" />
  <img src="https://img.shields.io/github/license/catowic/Socialess_Social?style=for-the-badge&color=18181b" alt="License" />
</p>

<p align="center">
  <a href="#-arayüz-önizlemesi">Arayüz</a> ·
  <a href="#-özellikler">Özellikler</a> ·
  <a href="#-güvenlik-ve-p2p-mimarisi">Güvenlik</a> ·
  <a href="#-yerel-depo-şeması">Yerel Depo</a> ·
  <a href="#-kurulum-ve-çalıştırma">Kurulum</a> ·
  <a href="#-yol-haritası">Yol Haritası</a>
</p>

---

**Kordon P2P** (`Socialess_Social`), merkezi bir sunucuya ihtiyaç duymadan çalışan, **HMAC-SHA256 anahtar doğrulamalı**, **ChaCha20-Poly1305 uçtan uca şifreli** ve **local-first** (`./depo/`) bir masaüstü **gizli twit grubu** platformudur. Arkadaş grupları tanıdıklar vasıtasıyla paylaştıkları `krd1:...` davet biletleriyle bir araya gelir; her grubun kendi **özel twit akışı** vardır ve bir grupta atılan twitler, yanıtlar ve tepkiler **yalnızca o grubun üyeleri** tarafından görülür.

---

## 🖼️ Arayüz Önizlemesi

<p align="center">
  <img src="./docs/assets/ui-showcase.jpg" alt="Kordon P2P Monochrome UI Showcase" width="100%" />
</p>

| Alan | Tasarım & İşlev |
| :--- | :--- |
| **Minimal Sabit İkon Rayı** | `64px` genişliğinde, açılıp kapanmayan, hover ile isim gösteren `#0a0a0c` monochrome ray. En üstte çevrimiçi noktalı **Profil Avatarınız** yer alır. |
| **Gizli Twit Grupları** | `comment-thread.tsx` uyarlaması: her grubun kendi şifreli Twitter/X akışı, zengin metin (`**kalın**`, `*italik*`, `` `kod` ``, `@etiket`), resim/GIF ekleme, sıralama/filtreleme ve açılır-kapanır yanıt dalları. |
| **Ana Akış & Profil** | Üyesi olduğunuz tüm grupların birleşik twit akışı (`#GrupAdı` rozetiyle), X tarzı hover profil kartı ve banner + istatistikli profil sayfası. |
| **Statik Bildirim Zili** | Sağ üstte her zaman sabit durur; takip ettiğiniz kişiler paylaşım yaptığında veya DM geldiğinde sayaç güncellenir. |

---

## ✨ Özellikler

- **Gerçek Zamanlı Şifreli P2P Sesli Sohbet (`kordon-voice/1.0`):**
  - Merkezi ses sunucusu veya VPN olmadan, doğrudan Iroh QUIC üzerinden **ChaCha20-Poly1305 şifreli** grup sesli odaları.
  - Tarayıcı donanım **yankı engelleme (AEC)**, **gürültü bastırma (NS)**, **VAD (konuşurken yeşil halka)**, **Sustur / Sağırlaştır**, **Mikrofon Testi** ve sekme değiştirsen bile bağlı kalan **Discord tarzı alt ses paneli**.
- **Gizli Grup Twit Akışı (Twitter/X Mantığı):**
  - **Sadece Grup Üyelerine Özel:** Her twit, seçilen grubun 256-bit `ChaCha20-Poly1305` anahtarıyla şifrelenir ve **yalnızca o grubun eşlerine** iletilir; grupta olmayan hiç kimse twitleri göremez.
  - **Birleşik Ana Akış & Grup Sekmeleri:** Sol menüden belirli bir `#grup` seçerek yalnızca o grubun twit akışına girebilir veya **Ana Akış** üzerinden üyesi olduğunuz tüm grupların twitlerini `#GrupAdı` rozetleriyle birleşik takip edebilirsiniz.
  - **Zengin Metin & Yanıt Dalları:** `**kalın**`, `*italik*`, `` `kod` ``, `@etiket`, resim/GIF (URL veya yerel dosya), `Ctrl + Enter` gönderim, `En Yeni / En Eski / Popüler` sıralama, `Tümü / Bildiri / Yanıtsız` filtreleri ve açılır-kapanır alt yanıt dalları.
  - **Takipleşme:** Ağdaki kullanıcılar, takipçi/takip sayıları, **Takip Et / Takiptesin**, **Profili Gör** ve **DM** kısayolları.
- **Profil, Hover Kartı & Sabitleme (Pinleme):**
  - Görünen ad, özel `@handle`, bio, profil resmi ve banner özelleştirme (**P2P üzerinden eşlere yayınlanır**).
  - Twit avatarının üzerine gelince açılan **Hover Profil Kartı** ve tıklayınca açılan **banner + istatistikli profil sayfası**.
  - **Sabitleme (Pinleme):** Yalnızca **profil sayfasında** (`authorized` / `admin` kullanıcılar için) aktiftir; ana akışta gösterilmez.
- **Davet Biletleri (`krd1:...`) & Birebir DM:**
  - Tanıdıklar üzerinden paylaşılan `krd1:...` davet bileti ile farklı Wi-Fi veya CGNAT ağlarından gizli twit grubuna katılma.
  - Birebir şifreli **DM** sohbetleri (yalnızca ilgili iki kullanıcı arasında).
  - **`@TestBot` (Authorized):** Seçili gruba otomatik test twiti ve DM yanıtı üreterek özellikleri tek başınıza test etme imkanı.
- **Yetkilendirme, Dashboard & Admin Paneli:**
  - **Beğeni / Dislike** ve **Alt Yorumlar** yalnızca onaylanmış (`admin`, `authorized`, `react`/`comment`/`verified` yetkili) kullanıcılara açıktır.
  - **Admin Rol Kilidi:** `admin` olan bir kullanıcı kendi rolünü düşüremez (hem UI hem Rust backend korumalı).
  - **Denetim Kaydı (`depo/audit.jsonl`):** Kim ne zaman ne yaptı, kim hangi yetkiyi verdi.
- **2 Cihazlı Hesap Anahtarlama:**
  - `krd-dev1:...` koduyla aynı hesap en fazla **2 cihazda** eşzamanlı kullanılabilir.
- **Oto-Güncelleme (GitHub Releases + SHA-256):**
  - Uygulama açılışta arka planda GitHub Releases (`latest.json`) sürümünü kontrol eder; yeni sürüm varsa üst barda **Güncelleme Var** rozeti gösterir.
  - Kullanıcı **istediği zaman** tıklayıp canlı ilerleme çubuğuyla indirebilir; SHA-256 bütünlük doğrulaması yapıldıktan sonra mevcut `kordon-p2p.exe` `./depo/` verilerine dokunmadan güncellenir ve uygulama otomatik yeniden başlar.

---

## 🔒 Güvenlik ve P2P Mimarisi

<p align="center">
  <img src="./docs/assets/security-flow.jpg" alt="Kordon P2P Encrypted Networking Flow" width="100%" />
</p>

```mermaid
flowchart LR
    UI["React + TypeScript (App.tsx, comment-thread.tsx)"] <-->|"Tauri IPC (invoke / emit)"| Core["Rust Çekirdeği (lib.rs)"]
    Core --> Storage["Yerel Depo (storage.rs -> ./depo/)"]
    Core --> Crypto["Şifreleme & HMAC (crypto.rs)"]
    Core --> Net["Iroh P2P Düğümü (network.rs)"]
    Net <-->|"QUIC / NAT Delme / N0 Relay (kordon-p2p/1.0)"| Peer["Diğer Kullanıcı Cihazları"]
    Peer <-->|"İsteğe Bağlı Kör Sync (kordon-sync/1.0)"| Srv["kordon-server (Headless Rust)"]
```

| Katman | Teknoloji / Yöntem |
| :--- | :--- |
| **Taşıma** | Iroh 1.7 QUIC (TLS 1.3 tabanlı, otomatik NAT delme + N0 şifreli relay) |
| **Erişim Doğrulama** | `HMAC-SHA256(group_key, "kordon-auth-v1\|" + group_id + "\|" + nonce + "\|" + sender_id)` |
| **Mesaj Şifreleme** | `ChaCha20-Poly1305` (rastgele 12 bayt nonce, `group_id` AAD) |
| **Anahtar Yönetimi** | Grup anahtarı (`rotate_group_key`) ve acil kişisel anahtar (`rotate_personal_key`) |
| **Temiz Port Kapanışı** | `RunEvent::Exit` ve `kordon-server` üzerinde `Ctrl+C` ile `endpoint.close().await` |

> Anahtara sahip olmayan rastgele bağlantılar el sıkışma aşamasında anında reddedilir.

---

## 💾 Yerel `depo/` Şeması

<details>
<summary><strong><code>depo/</code> klasör yapısını görmek için tıklayın</strong></summary>

Tüm veriler proje kökündeki `depo/` klasöründe tutulur ve `.gitignore` ile GitHub'a gönderilmez:

```text
depo/
├── identity.json          # Kişisel kimlik, rol, bio, avatar, banner, linked_devices
├── users.json             # Ağdaki kullanıcılar, roller, yetkiler, takipçi/takip listeleri
├── groups.json            # Gruplar, 256-bit grup anahtarları ve bilinen eş adresleri
├── feed.jsonl             # Tüm grup twitleri, bildiriler ve yanıt kayıtları (group_id izoleli)
├── notifications.json     # Statik bildirim zili geçmişi
├── audit.jsonl            # Kim ne yaptı denetim kayıtları
├── chats/<group_id>.jsonl # Grup sohbet mesaj geçmişi
└── dms/<peer_id>.jsonl    # Birebir DM mesaj geçmişi
```

</details>

---

## 🧩 Proje Yapısı & Tauri IPC Referansı

<details>
<summary><strong>Proje dizin ağacını görmek için tıklayın</strong></summary>

```text
p2p-chat-rs/
├── .github/workflows/build.yml        # Otomatik Windows .exe + kordon-server.exe derleme
├── docs/assets/                       # README görselleri (banner, ui, security)
├── src/
│   ├── main.tsx                       # React root
│   ├── index.css                      # Koyu monochrome temel tema (#0a0a0c)
│   ├── App.css                        # Arayüz + monochrome tema stilleri
│   ├── App.tsx                        # Sol ikon rayı, gizli grup twit akışı, DM, profil, admin, dashboard
│   └── components/ui/
│       ├── comment-thread.tsx         # Grup twit akışı, grup seçici ve yanıt dalları
│       └── dashboard-sidebar.tsx      # Alternatif akordeon menü bileşeni
└── src-tauri/
    ├── Cargo.toml                     # default-run = "kordon-p2p"
    ├── tauri.conf.json
    ├── .taurignore                    # depo/ değişimlerinde dev restart döngüsünü önler
    └── src/
        ├── main.rs                    # Masaüstü giriş noktası
        ├── lib.rs                     # Tauri state, IPC komutları ve temiz kapanış
        ├── crypto.rs                  # HMAC-SHA256 & ChaCha20-Poly1305
        ├── storage.rs                 # depo/ yönetimi ve grup izoleli feed depolama
        ├── network.rs                 # Iroh 1.7 Endpoint ve grup bazlı P2P senkronizasyon
        ├── updater.rs                 # GitHub Releases oto-güncelleme + SHA-256 doğrulama
        └── bin/kordon-server.rs       # Headless şifreli sync düğümü (kordon-sync/1.0)
```

</details>

<details>
<summary><strong>Tauri IPC Komut Referansını görmek için tıklayın</strong></summary>

| Kategori | Komutlar |
| :--- | :--- |
| **Kimlik & Profil** | `get_status`, `set_nickname`, `update_profile`, `rotate_personal_key`, `create_device_pairing_code`, `link_second_device` |
| **Gruplar** | `list_groups`, `create_group`, `rotate_group_key`, `get_invite_ticket`, `join_group_with_ticket`, `leave_group`, `update_group_info`, `kick_group_member`, `get_group_members`, `send_typing`, `get_messages`, `send_message` |
| **Grup Twit Akışı** | `get_feed`, `publish_feed_item`, `edit_feed_item`, `react_feed_item`, `toggle_pin_feed_item`, `delete_feed_item` |
| **DM** | `get_dms`, `send_dm` |
| **Takip & Bildirim** | `list_users`, `toggle_follow`, `get_notifications`, `mark_notifications_read` |
| **Sync & Depo** | `get_sync_config`, `set_sync_server`, `sync_now`, `get_storage_usage`, `cleanup_storage` |
| **P2P Sesli Sohbet** | `get_voice_state`, `join_voice_channel`, `leave_voice_channel`, `set_voice_mute_deafen`, `send_voice_frame` |
| **Yönetim & Test** | `set_user_role`, `get_audit_logs`, `get_dashboard_stats`, `trigger_test_bot_post` |
| **Oto-Güncelleme** | `check_for_update`, `install_update` |

</details>

---

## 🚀 Kurulum ve Çalıştırma

### Gereksinimler (Windows)
- **Node.js** (v20+)
- **Rust** (`stable-x86_64-pc-windows-msvc`)
- **Visual Studio 2022 Build Tools / Community** (C++ Masaüstü Geliştirme — `vcvars64.bat`)

### Geliştirme Modu
```bat
call "C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat"
cd C:\Users\catowic_\Documents\AI\p2p-chat-rs
npm install
npm run tauri dev
```

### Build & Test
```bat
npm run build
cd src-tauri
cargo test
```

### `kordon-server` Çalıştırma
```bat
cd src-tauri
cargo run --bin kordon-server
```

### GitHub Releases & Kurulum Sihirbazı (`v0.0.1-beta`)
Her `main` push işleminde `.github/workflows/build.yml` otomatik olarak çalışır ve **Releases → `Kordon P2P v0.0.1-beta`** altına şunları yayınlar:
- **`Kordon P2P_0.0.1-beta_x64-setup.exe`** — Türkçe/İngilizce Windows kurulum sihirbazı (yönetici izni gerektirmez, Masaüstü + Başlat Menüsü kısayolu ve Windows Kaldırıcı ekler; veriler `%LOCALAPPDATA%\KordonP2P\depo` altında saklanır).
- **`kordon-p2p.exe`** — Taşınabilir (portable) sürüm ve uygulama içi oto-güncelleme hedefi.
- **`kordon-server.exe`** — Headless şifreli sync sunucusu.

---

## 🗺️ Yol Haritası

- [x] Grup içi çevrimiçi üye listesi, grup yönetimi (ayrıl/üye çıkar/düzenle) ve yazıyor göstergesi
- [x] Takip etme, silme, sabitleme, düzenleme ve Admin rol değişikliklerinin P2P yayını
- [x] Masaüstü arayüzüne `kordon-server` çevrimdışı sync bağlantısı eklenmesi
- [x] Arama, `#hashtag` filtreleme, twit düzenleme ve alıntılama (quote)
- [x] Masaüstü bildirimleri, bildirim sesi ve yerel depo temizleme önerileri
- [ ] macOS (`.dmg`) ve Linux (`.AppImage` / `.deb`) crossplay derlemeleri
- [ ] Mobil uygulama (Android / iOS)

---

## 📄 Lisans

Bu proje [LICENSE](LICENSE) dosyasında belirtilen lisans altında dağıtılmaktadır.
