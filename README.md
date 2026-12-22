# 🎮 Local Network Remote Control System

![React](https://img.shields.io/badge/Frontend-React%20%2B%20Vite-61DAFB?logo=react&logoColor=white)
![Node.js](https://img.shields.io/badge/Backend-Node.js-339933?logo=nodedotjs&logoColor=white)
![WebRTC](https://img.shields.io/badge/Streaming-WebRTC-FF4500?logo=webrtc&logoColor=white)

Bir bilgisayarın ekranını düşük gecikmeyle paylaşıp telefon, tablet veya başka bir
bilgisayardan kontrol etmeyi sağlar. İki çalışma biçimi vardır:

- **Yerel ağ (LAN):** Hepsi aynı Wi‑Fi'de. Kurulum tek komut, dış sunucu gerekmez.
- **Sunucu üzerinden (relay):** Kontrol edilen makine ile kontrol eden cihaz farklı
  ağlarda/internette. Görüntü ve ses iki cihaz arasında şifreli (WebRTC) akar, doğrudan
  kurulamazsa TURN sunucusu aktarır. Klavye/fare komutları ise sunucunun üzerinden
  (HTTPS/WSS) ajana iletilir; yani sunucuyu işleten komutları görebilir.

## Roller

| Rol | Nerede çalışır | Görevi |
|---|---|---|
| **Sinyal sunucusu** | Yerelde aynı makinede, relay'de VPS'te | Eşleştirme + WebRTC sinyalleşmesi. **Hiçbir tuş/fareyi kendi üstünde çalıştırmaz.** |
| **Ajan** | Kontrol edilecek makinede | Klavye/fareyi yalnızca o makinede uygular (nut.js). |
| **Ekran (tarayıcı)** | Kontrol edilecek makinede | Ekranı paylaşır. Oturuma host **PIN**'iyle bağlanır. |
| **Kontrolcü** | Telefon/tablet/PC | Ekrandaki 6 haneli **kod**la bağlanır, komut gönderir. |

## Gereksinimler
- Kontrol edilecek makinede [Node.js](https://nodejs.org/) 20.19+
- Kurulum: `npm run setup`

---

## 1) Yerel ağ modu

Kontrol edilecek bilgisayarda:

```bash
npm start
```

Terminalde şöyle bir çıktı belirir:

```
✅ Hazır. Ekranı paylaşmak için bu bilgisayarda açın (PIN hazır gelir):
   https://localhost:3000/share#h=...&pin=273637
   ...
   Kontrol edecek telefon/bilgisayar aynı Wi-Fi'den ana adrese bağlanır:
   https://192.168.1.50:3000
```

1. **Bu bilgisayarda** terminaldeki `/share...` bağlantısına tıklayın (PIN hazır gelir),
   sertifika uyarısını geçin, **Tüm ekran**'ı seçip paylaşın.
2. **Telefonda** QR'ı okutun ya da ana adresi açıp listeden bu makineyi seçin ve
   ekranda görünen 6 haneli kodu girin.

> `/share` bağlantısını yalnızca terminali gören kişi görür; PIN budur. Birisi
> uygulamayı bir tünelle dışarı açsa bile, PIN'i görmeyen kimse ekran olup kontrolü
> ele geçiremez.

- **Paylaşımı Durdur** bağlı cihazların erişimini iptal eder. Programı yeniden başlatmadan
  tekrar paylaşabilirsiniz; cihazlar yeni kodu girer.
- Ana sayfadaki **Bu Bilgisayarın Ekranını Paylaş** düğmesi de PIN'i sorar (sunucuya
  tek makine kayıtlıyken).
- Birden fazla ekran varsa **ana ekranı** paylaşın: fare yalnızca ana ekrana gider.

---

## 2) Sunucu (relay) modu — PC → sunucu → başka cihaz

Kontrol eden ve edilen farklı ağlardaysa ortada herkese açık bir sunucu gerekir.

### a. Sunucuyu (VPS) hazırlayın

```bash
# Ortak sır: yalnızca sizin kontrol edilecek makineleriniz bu sırla kaydolabilir
export RELAY_SECRET=$(openssl rand -base64 24)
export PUBLIC_HOST=alan-adiniz.com         # DNS rebinding koruması için
export TLS_CERT=/etc/letsencrypt/live/alan-adiniz.com/fullchain.pem
export TLS_KEY=/etc/letsencrypt/live/alan-adiniz.com/privkey.pem
export PORT=8443
npm run relay
```

- **TLS zorunlu:** Ekran paylaşımı yalnızca HTTPS'te çalışır. Gerçek sertifika verin
  (Let's Encrypt artık IP için de sertifika veriyor) ya da önüne TLS sonlandıran bir
  ters proxy (Caddy/Nginx) koyup `BEHIND_PROXY=1` ile çalıştırın.
- Güvenlik duvarında yalnızca gereken portları açın.
- Sertifika dosyaları açılışta okunur: yenilenince relay'i yeniden başlatın (certbot için
  `--deploy-hook`).

`BEHIND_PROXY=1` kullanırken:
- Proxy WebSocket yükseltmesini iletmeli ve `Host` ile `X-Forwarded-For` başlıklarını
  göndermeli. Caddy bunu kendiliğinden yapar; Nginx için:
  ```nginx
  location / {
    proxy_pass http://127.0.0.1:8443;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  }
  ```
- Bu modda uygulama yalnızca `127.0.0.1`'i dinler. Proxy başka bir makinede ya da
  konteynerdeyse `HOST=0.0.0.0` verin ve `PORT`'u güvenlik duvarıyla yalnızca proxy'ye
  açın; yoksa deneme sınırı uydurma adreslerle aşılabilir.
- Dışarıdaki port 443 değilse `PUBLIC_URL=https://alan-adiniz.com:PORT` verin (davet
  linki ve QR bu adresi kullanır).

### b. TURN sunucusu (çoğu internet bağlantısı için gerekir)

İki taraf da NAT ardındayken (özellikle mobil operatörlerde) doğrudan P2P kurulamaz;
trafiği aktaran bir TURN sunucusu gerekir. Bu projede test edilmiş kurulum:

```ini
# /etc/turnserver.conf  (coturn)
listening-port=3478
realm=alan-adiniz.com
use-auth-secret
static-auth-secret=AYNI_TURN_SIRRINIZ
# SSRF önlemi: TURN'ün iç ağa/metadata'ya aktarmasını engelle
no-multicast-peers
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
```

Relay'i TURN bilgileriyle başlatın (istemciler kısa ömürlü, sırrı içermeyen kimlik alır):

```bash
export TURN_HOST=alan-adiniz.com TURN_SECRET=AYNI_TURN_SIRRINIZ TURN_PORT=3478
npm run relay
```

> **coturn sürümü:** `denied-peer-ip` ACL'sini aşan birkaç CVE (CVE‑2026‑27624,
> ‑73212, ‑73213) **4.16.0** öncesinde giderilmedi. **coturn 4.16.0 veya üstünü**
> kullanın; ayrıca TURN sunucusunun iç ağa erişimini işletim sistemi güvenlik
> duvarıyla da kısıtlayın (ACL'e tek başına güvenmeyin).

### c. Kontrol edilecek makinede ajanı çalıştırın

```bash
RELAY_URL=https://alan-adiniz.com:8443 RELAY_SECRET=<sunucudaki sır> LABEL="Ofis PC" npm run agent
```

Windows PowerShell'de:

```powershell
$env:RELAY_URL='https://alan-adiniz.com:8443'; $env:RELAY_SECRET='<sunucudaki sır>'; $env:LABEL='Ofis PC'; npm run agent
```

Ajan bir host PIN basar. **Bu makinede** tarayıcıda ajanın yazdığı `/share#h=...`
bağlantısını açın, PIN'i girin ve ekranı paylaşın. Artık bu makine, relay'e bağlı
herhangi bir cihazdan (kodla) kontrol edilebilir.

---

## Dokunma hareketleri (Normal Kullanım)

| Hareket | Karşılığı |
|---|---|
| Dokun | Sol tık |
| Basılı tut | Sağ tık |
| İki parmakla kaydır | Tekerlek |
| El simgesi açıkken sürükle | Basılı tutarak sürükle |
| Klavye simgesi | Metin (Türkçe dahil) ve özel tuşlar |

Oyuncu Modu'nda sürükle‑bırak düzenli sanal gamepad; tuş atamaları telefonda saklanır.

Bilgisayardan (fiziksel klavyeyle) kontrol ederken:

- **Harf, rakam ve özel tuşlar tuş olarak gider**, basılı tutulunca tekrarlar. Harfte,
  kontrol eden klavyede yazdığınız harfin tuşuna basılır (AZERTY, QWERTZ, Türkçe F de
  doğru çalışır).
- **Noktalama, işaretler ve ğ, ü, ş, ö, ç gibi harfler yazılan karakter olarak gider**
  (rakam satırında Shift/AltGr ile çıkanlar da); düzenler farklı olsa da doğru çıkar.
  Bu yüzden oyunda Shift+1 gibi birleşimler tuş olarak gitmez.
- **Ctrl/Alt/⌘ kısayolları** harfte ve `-` `.` `,` işaretlerinde karaktere göre eşlenir;
  yakınlaştırma (Ctrl+`+` / Ctrl+`=`) sayı takımının artısıyla gider (bu yüzden Word'deki
  alt/üst simge kısayolu çalışmaz). Diğer noktalama kısayolları kontrol edilen makinenin
  düzenine bağlıdır (Türkçe Q'da rakama dönebilir).
- İstisna: kontrol edilen makine Türkçe Q iken İngilizce klavyenin `i` tuşu `ı` yazar.

Metin Windows/macOS'ta çoğu karakter için panodan yapıştırılır: kontrol edilen makinede
panodaki yazı geri konur, ama kopyalanmış resim/dosya kaybolabilir.

## En düşük gecikme için
1. Kontrol edilen makineyi modeme **kabloyla**, telefonu **5 GHz** Wi‑Fi'ye bağlayın.
2. Oyunun FPS'ini sınırlayın; ekran kartı %100 doluyken yakalama da takılır.
3. Tarayıcıda **donanım hızlandırma** açık olsun; ekran sayfasında önizlemeyi kapalı tutun.
4. Ekran sayfası sınırı gösterir: *ağ yetişmiyor* ya da *işlemci yetişmiyor* yazıyorsa
   daha düşük bir yayın profili seçin. Relay'de ek olarak TURN aktarması gecikme ekler.

## 🔒 Güvenlik modeli

Üç ayrı sır, üç ayrı rolü korur ve hiçbiri IP'ye dayanmaz:

- **Ajan sırrı / RELAY_SECRET:** Yalnızca sizin makineleriniz kontrol edilebilir host
  olarak kaydolabilir.
- **Host PIN:** Ekranı yalnızca PIN'i bilen (terminali gören) kişi paylaşabilir.
- **Eşleştirme kodu:** Kontrolcü yalnızca ekranda görünen tek kullanımlık kodla bağlanır.

Ek korumalar: 5 yanlış denemede IP 1 dakika, bir oturumdaki toplam 20 yanlış denemede o
oturum 1 dakika kilitlenir (denemeler sürerse 15 dakikaya kadar uzar); kod her kullanımda
ve bir cihaz çıkarılınca yenilenir; komutlar yalnızca ekran paylaşılırken iletilir; görüntü/ses WebRTC (DTLS‑SRTP),
komutlar HTTPS/WSS ile şifrelidir; yabancı sitelerden gelen bağlantılar ve DNS rebinding
reddedilir; eşleşmemiş hiçbir cihazın komutu işlenmez; yayın durunca tüm erişimler iptal
olur ve basılı kalan tuşlar bırakılır.

**Bilinmesi gerekenler**
- Bağlanan cihaz makineyi sizin gibi kullanabilir; kodu yalnızca güvendiğiniz kişiye verin.
- Ortak bir relay'de, bağlı herkes canlı host'ların **etiketini** görebilir (kullanıcı
  adı veya geçmiş değil). Gizlilik için kendi relay'inizi çalıştırın.
- Uygulamanın **yerel sürümünü** tünelle (ngrok, `ssh -R`, port yönlendirme) dışarı
  açmayın; internetten erişim için **relay modunu** kullanın.

## 🛠 Sorun giderme
- **Telefon açamıyor (yerel):** Aynı ağ mı? Windows Güvenlik Duvarı'nda Node.js'e *Özel
  ağ* izni verin ve ev Wi‑Fi'nizin profili **Özel** olsun (Windows bazen *Genel* seçer;
  o zaman Özel ağ izni işlemez). Misafir ağları/"AP isolation" cihazları birbirinden ayırır.
- **Bağlanıyor ama görüntü gelmiyor (relay):** TURN kurun (yukarıda). Çoğu mobil ağ
  TURN olmadan bağlanamaz.
- **Fare kayıyor:** Pencere/sekme değil **Tüm ekran** paylaşın.
- **macOS'ta tuşlar çalışmıyor:** Sistem Ayarları > Gizlilik ve Güvenlik >
  **Erişilebilirlik**'te terminale izin verin.
- **Windows'ta oyun içinde tuşlar çalışmıyor:** Oyun yöneticiyse terminali de yönetici
  açın; oyunu *çerçevesiz pencere* modunda deneyin.

> Tuşlar işletim sisteminin standart girdi arayüzüyle gönderilir; bu bir donanım
> sürücüsü değildir. Hile korumalı oyunlar yazılımsal girdiyi engelleyebilir veya kural
> ihlali sayabilir. Çevrimiçi oyunlarda önce oyunun kurallarına bakın.

## 🏗 Yapı
```
backend/index.js            Mod seçici: local | relay | agent
backend/src/signaling.js    Eşleştirme, yetki, WebRTC sinyalleşmesi (komut uygulamaz)
backend/src/agent.js        Relay'e bağlanan girdi ajanı
backend/src/input.js        Girdi doğrulama ve sıralama
backend/src/nut-driver.js   nut.js ile fare/klavye
backend/src/turn.js         Geçici TURN kimlik bilgileri
frontend/src/pages/         Paylaşım, kontrolcü ve seçim ekranları
frontend/src/lib/stream.js  Yayın profilleri ve WebRTC ayarları
```

## 👨‍💻 Geliştirme
```bash
npm run dev:backend    # 1. terminal (localhost:3001)
npm run dev:frontend   # 2. terminal (https://localhost:3000)
npm test               # backend ve arayüz testleri + lint
```
