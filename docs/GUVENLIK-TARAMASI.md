# Güvenlik Taraması — Bulgular (ozknnberat/localnetworkremotecontrolsystem)

Tarih: 2026-12-22. Taranan: teslim ettiğim "tam sürüm" (henüz GitHub'da değil).

## Kullanılan yöntemler
- Bağımlılık: `npm audit`, `osv-scanner` (236+184 paket)
- Sır taraması: `gitleaks` (git geçmişi + çalışma kopyası)
- Statik analiz: `semgrep` (JS/TS kuralları) + `CodeQL` (security-extended)
- TLS: testssl.sh
- Elle: izole laboratuvar ağında (ev NAT + mobil NAT + internet) gerçek saldırı denemeleri

## Bulgular

### V1 — KRİTİK: "Yerel makine" kararı IP'ye güveniyor (tünel/ters proxy ile ele geçirme)
`isThisMachine` kaynağı TCP adresinden okuyor. Uygulama bir tünel (ngrok, frp, `ssh -R`),
ters proxy veya port yönlendirmeyle dışarı açılırsa, dışarıdan gelen bağlantı 127.0.0.1
görünür → sunucu onu "bu bilgisayar" sayar → saldırgan kod girmeden host olur ve klavye/fare
gönderir. Laboratuvarda doğrulandı: dışarıdaki cihaz kurbanın makinesinde tuşa bastı.
LAN'da, tünelsiz kullanımda tetiklenmez.
Kök neden: güvenlik sınırının IP temelli olması. Çözüm: IP'yi sınır olarak bırakmak,
yetkiyi yalnızca terminaldeki host PIN'ine + eşleştirme koduna dayandırmak.

### V2 — ORTA: Oturum geçmişi herkese açık (relay/çok-cihaz durumunda)
`sessions_update` bağlanan her cihaza kullanıcı adlarını ve geçmişi yolluyordu. LAN'da
düşük risk; sunucu/relay senaryosunda veri sızıntısı. Çözüm: yalnızca canlı host'ların
etiketi paylaşılır.

### V3 — DÜŞÜK: Statik dosya sunumunda hız sınırı yok (CodeQL js/missing-rate-limiting)
SPA dosyalarını sunan handler sınırsız. Pratik etkisi düşük; yine de bağlantı/istek
sınırı eklenecek.

### V4 — DÜŞÜK: nut.js'in görüntü bağımlılığında (jimp/file-type) orta seviye uyarı
Proje bu özelliği kullanmıyor; yama üst projeden gelene kadar kalıyor.

## Araçların temiz çıktığı yerler
- gitleaks: sır yok (geçmiş dahil)
- Kendi kodumda: enjeksiyon, path traversal, prototip kirliliği, güvensiz regex — yok
- Lockfile: tüm paketler registry.npmjs.org'dan, integrity hash'li

---

## Düzeltmeler ve doğrulama (v2 — relay mimarisi)

Mimari ayrıştırıldı: sinyal sunucusu artık hiçbir komutu kendi üstünde çalıştırmaz;
girdi yalnızca kontrol edilen makinedeki **ajan** süreci tarafından uygulanır. Yetki
IP yerine üç sırra dayanır (ajan sırrı, host PIN, eşleştirme kodu).

### V1 (kritik) — kapatıldı ve doğrulandı
İzole laboratuvarda (ev NAT + mobil NAT + internet) tünel saldırısı tekrarlandı:
saldırgan artık ajan (bad_token), ekran (bad_pin) ve kontrolcü (bad_code) olamıyor;
kurbanın makinesine hiçbir tuş ulaşmıyor.

### Relay modu — güvenlik testleri (saldırgan internet konumunda)
- Ajan kaydı: RELAY_SECRET olmadan reddedildi.
- Ekran olma: PIN olmadan reddedildi.
- Kontrolcü olma: kod olmadan reddedildi.
- DNS rebinding (sahte Host başlığı): reddedildi.
- 6 haneli kod brute-force: 5 denemede IP kilitlendi.

### Relay modu — işlevsel testler (çift NAT)
- Konak (cone) NAT: doğrudan P2P (prflx) kuruldu, tuş ulaştı.
- Simetrik NAT (mobil operatör benzeri): TURN üzerinden (relay adayı) bağlandı, tuş ulaştı.

### Ek sağlamlaştırmalar
- Statik sunucuya hız sınırı (CodeQL js/missing-rate-limiting kapatıldı).
- Güvenlik başlıkları (X-Frame-Options, nosniff, Permissions-Policy vb.).
- Oturum geçmişi artık herkese yayınlanmıyor; yalnızca canlı host etiketi.
- Deneme kayıtları için periyodik bellek temizliği.

### Kalan düşük riskler
- nut.js'in görüntü bağımlılığında (jimp/file-type) orta seviye uyarı; proje kullanmıyor.
- Ortak relay'de canlı host etiketleri bağlı herkese görünür (kullanıcı adı/geçmiş değil).
- coturn 4.16.0 öncesi denied-peer-ip CVE'leri: README'de 4.16+ ve güvenlik duvarı önerildi.
