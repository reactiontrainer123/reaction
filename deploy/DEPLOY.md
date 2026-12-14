# Серверийг VPS дээр байрлуулах

Энэ заавар **Ubuntu 22.04/24.04** + **Caddy** (HTTPS автоматаар) + **systemd**
дээр тулгуурласан. Өгөгдлийн сан нь SQLite — нэг файл, тусдаа DB сервер
шаардахгүй.

Домэйн: **`rtrainer.duckdns.org`** (DuckDNS, үнэгүй). Бүх тохиргооны файлд
энэ нэрийг аль хэдийн бичсэн байгаа.

---

## 0. Юу бэлдэх вэ

| Зүйл | Тайлбар |
|------|---------|
| VPS | 1 vCPU / 1 GB RAM хангалттай (Hetzner, DigitalOcean, Vultr…) |
| Домэйн | `rtrainer.duckdns.org` → VPS-ийн IP рүү **A бичлэг** |
| Порт | 80, 443 нээлттэй байх (Caddy гэрчилгээ авахад 80 хэрэгтэй) |

> **Яагаад домэйн хэрэгтэй вэ?** `wss://` (шифрлэгдсэн WebSocket) болон
> HTTPS-д гэрчилгээ хэрэгтэй бөгөөд Let's Encrypt нь IP хаяг дээр гэрчилгээ
> олгодоггүй. Домэйн авах боломжгүй бол **§ 0-A**-г уншина уу — үнэгүй
> домэйн авах, эсвэл зөвхөн IP-гээр ажиллуулах зам бий.

---

## 0-A. Домэйнгүй ажиллуулах (public IP л байгаа үед)

Домэйн авах боломжгүй бол **гурван зам** байна. Эхнийх нь үнэгүй бөгөөс
HTTPS-тэй тул хамгийн сайн.

### Зам 1 — Үнэгүй домэйн  ✅ СОНГОСОН

[DuckDNS](https://www.duckdns.org) нь үнэгүй дэд домэйн өгдөг. Энэ нь жинхэнэ
нийтийн хостын нэр тул **Let's Encrypt гэрчилгээ олгоно** — үндсэн `Caddyfile`
хэвийн ажиллана.

**`rtrainer.duckdns.org`** аль хэдийн авсан. Үлдсэн зүйл:

1. duckdns.org дээрх «current ip» талбарт **серверийн public IP**-г бичиж
   «update ip» дарна.
2. Шалгана:

   ```bash
   dig +short rtrainer.duckdns.org      # серверийн IP гарах ёстой
   ```

3. § 1-ээс цааш үргэлжлүүлнэ. Caddy гэрчилгээг өөрөө авна.

> Гэрчилгээ авахад 80 порт нээлттэй байх шаардлагатай (§ 7).

#### IP өөрчлөгдвөл (динамик IP)

Статик IP бол энэ хэсгийг алгасна. Динамик бол duckdns.org дээрх **token**-оо
аваад 5 минут тутам шинэчилнэ:

```bash
sudo tee /usr/local/bin/duckdns-update >/dev/null <<'SH'
#!/usr/bin/env bash
curl -fsS "https://www.duckdns.org/update?domains=rtrainer&token=ТОКЕНОО-БИЧНЭ&ip="
SH
sudo chmod +x /usr/local/bin/duckdns-update
( sudo crontab -l 2>/dev/null; echo "*/5 * * * * /usr/local/bin/duckdns-update >/dev/null 2>&1" ) | sudo crontab -
```

> `&ip=` хоосон бол DuckDNS хүсэлт ирсэн IP-г өөрөө тогтооно.
> Token нь нууц үг адил — файлыг зөвхөн root уншдаг байлгана
> (`sudo chmod 700 /usr/local/bin/duckdns-update`).

Бусад үнэгүй сонголт: [FreeDNS](https://freedns.afraid.org),
[No-IP](https://www.noip.com) (үнэгүй эрхийг сар бүр сунгах шаардлагатай).

> Хэрэв гэрчилгээ авахад `too many certificates` гэж алдаа гарвал тухайн
> үйлчилгээ Let's Encrypt-ийн хязгаарт хүрсэн байна. Өөр үйлчилгээ сонгох,
> эсвэл Зам 2-оор түр ажиллуулаад дараа нь дахин оролдоно.

### Зам 2 — Зөвхөн IP, HTTPS-гүй (хамгийн хялбар)

Юу ч бүртгүүлэхгүйгээр шууд ажиллана. Caddy ч хэрэггүй.

`.env`:

```ini
PORT=8080
HOST=0.0.0.0                     # гаднаас шууд хандана
PUBLIC_URL=http://203.0.113.5:8080
SECURE_COOKIES=0                 # HTTP тул 0 (1 бол нэвтэрч чадахгүй)
TRUST_PROXY=0
DB_FILE=/opt/reaction-trainer/server/data/trainer.db
```

Галт хана:

```bash
sudo ufw allow 8080/tcp
```

Хаяг: `http://203.0.113.5:8080`

ESP32-ийн тохиргооны хуудсан дээр:

| Талбар | Утга |
|---|---|
| Сервер | `203.0.113.5` |
| Порт | `8080` |
| Зам | `/ws/device` |
| TLS | ☐ **авна** |

Порт бичихгүй цэвэрхэн хаягтай (`http://203.0.113.5`) болгох бол Caddy-г
ашиглана:

```bash
sudo cp deploy/Caddyfile.no-domain /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Тэгвэл `.env` дотор `HOST=127.0.0.1`, `TRUST_PROXY=1`, `PUBLIC_URL=http://203.0.113.5`
болгоод ESP32 дээр порт `80` гэж бичнэ.

> ⚠ **Юу алдах вэ:** HTTPS байхгүй тул багшийн **нууц үг, нэвтрэлтийн cookie,
> хүүхдийн нэрс нь шифрлэгдээгүй** дамжина. Нэг WiFi дээрх хүн, интернэт
> үйлчилгээ үзүүлэгч нь уншиж чадна. Хэмжилтийн өгөгдөл эмзэг биш ч **нууц
> үгээ бусад газар ашигладагаасаа ялгаатай** болгоорой. Боломжтой бол
> Зам 1 рүү шилжинэ үү — үнэгүй.

### Зам 3 — IP дээр өөрийн гэрчилгээ

Caddy нь IP хаяг дээр дотоод CA-гаар гэрчилгээ үүсгэж чадна (`tls internal`).
ESP32 талдаа тэр гэрчилгээг `WSS_CA_CERT`-д хийж **pin** хийвэл хайрцаг ↔ сервер
хоорондын холбоо жинхэнэ хамгаалагдана. Гэхдээ **хөтөч бүрт анхааруулга
гарна** (эсвэл багш бүрийн компьютерт root CA суулгах хэрэгтэй) тул
практик дээр Зам 1 илүү дөхөм.

---

## 1. Систем бэлдэх

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y curl git sqlite3 build-essential

# Node.js 22 LTS
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v          # v22.x байх ёстой
```

Caddy:

```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
  | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
  | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install -y caddy
```

---

## 2. Хэрэглэгч, код

Систем бүхэлдээ `root`-оор ажиллах ёсгүй — тусдаа хэрэглэгч үүсгэнэ:

```bash
sudo useradd --system --create-home --home-dir /opt/reaction-trainer trainer
```

Кодоо хуулна (git эсвэл `scp`):

```bash
sudo -u trainer git clone <таны-repo> /opt/reaction-trainer
# эсвэл локал компьютерээсээ:
#   scp -r reaction-trainer root@<IP>:/opt/
#   sudo chown -R trainer:trainer /opt/reaction-trainer
```

Сангуудыг суулгана:

```bash
cd /opt/reaction-trainer/server
sudo -u trainer npm ci --omit=dev
```

> `better-sqlite3` нь эх кодоос хөрвүүлэгддэг тул `build-essential` хэрэгтэй.
> Хэрэв алдаа гарвал: `sudo apt install -y python3 make g++`.

---

## 3. Тохиргоо (.env)

```bash
sudo -u trainer cp /opt/reaction-trainer/server/.env.example \
                   /opt/reaction-trainer/server/.env
sudo -u trainer nano /opt/reaction-trainer/server/.env
```

Нийтийн сервер дээрх **зөв утгууд**:

```ini
PORT=8080
HOST=127.0.0.1                       # зөвхөн Caddy дотроос хандана
PUBLIC_URL=https://rtrainer.duckdns.org
SECURE_COOKIES=1                     # HTTPS тул заавал 1
TRUST_PROXY=1                        # Caddy-ийн ард байгаа тул 1
DB_FILE=/opt/reaction-trainer/server/data/trainer.db
```

> ⚠ `SECURE_COOKIES=1` бол **зөвхөн HTTPS-ээр** нэвтэрч чадна. Домэйн
> ажиллаж байгаа эсэхийг эхлээд шалгаад дараа нь 1 болгоно.

Өгөгдлийн сангийн хавтас:

```bash
sudo -u trainer mkdir -p /opt/reaction-trainer/server/data
```

---

## 4. systemd үйлчилгээ

```bash
sudo cp /opt/reaction-trainer/deploy/reaction-trainer.service \
        /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now reaction-trainer
sudo systemctl status reaction-trainer
```

Лог харах:

```bash
journalctl -u reaction-trainer -f
```

Эхлэхдээ дараах мэдээллийг хэвлэнэ:

```
   Сонсож байна : 127.0.0.1:8080
   Нийтийн хаяг : https://rtrainer.duckdns.org
   Төхөөрөмж    : wss://rtrainer.duckdns.org/ws/device
   Багш: 0   Төхөөрөмж: 0
   ⚠  Багшийн аккаунт байхгүй. Хуудсаа нээж бүртгүүлнэ үү.
```

---

## 5. Caddy

```bash
sudo cp /opt/reaction-trainer/deploy/Caddyfile /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

> Домэйнгүй бол `Caddyfile`-ийн оронд `Caddyfile.no-domain`-г хуулна
> (§ 0-A, Зам 2). Эсвэл Caddy-г огт ашиглахгүй ч болно.

Хэдхэн секундын дараа `https://rtrainer.duckdns.org` нээгдэнэ. Гэрчилгээг
Caddy өөрөө авч, 90 хоног тутамд өөрөө шинэчилнэ.

Шалгах:

```bash
curl -s https://rtrainer.duckdns.org/api/health
# {"ok":true,"version":"3.0.0","time":"...","uptimeSec":12}
```

---

## 6. Эхний багшийн бүртгэл

Хөтчөөр `https://rtrainer.duckdns.org/login.html` → **Багш** → «Шинээр үүсгэх».

> Анхны суулгалтын дараа хуучин (v2) өгөгдөл байвал эхний багшид
> автоматаар шилжинэ (`adoptOrphans`).

---

## 7. Галт хана

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80,443/tcp
sudo ufw enable
```

**8080 портыг гаднаас нээх ХЭРЭГГҮЙ** — Node нь зөвхөн 127.0.0.1 дээр сонсдог.

> Caddy-гүйгээр, зөвхөн IP-гээр ажиллуулж байвал (§ 0-A, Зам 2) эсрэгээр
> `sudo ufw allow 8080/tcp` хийж, 80/443-г нээх шаардлагагүй.

---

## 8. Нөөцлөлт

```bash
sudo mkdir -p /var/backups/reaction-trainer
sudo crontab -e
```

Нэмнэ:

```
15 3 * * *  /opt/reaction-trainer/deploy/backup.sh
```

Өдөр бүр 03:15-д нөөцөлж, 30 хоногоос хуучныг устгана.

> SQLite-ийг ажиллаж байхад нь `cp`-ээр хуулж **болохгүй**. `backup.sh` нь
> `sqlite3 .backup` ашигладаг тул серверийг зогсоох шаардлагагүй.

---

## 9. Шинэчлэлт гаргах

```bash
cd /opt/reaction-trainer
sudo -u trainer git pull
cd server && sudo -u trainer npm ci --omit=dev
sudo systemctl restart reaction-trainer
```

Өгөгдлийн сангийн бүтцийн өөрчлөлт (migration) нь эхлэхэд **автоматаар**
ажиллана — гараар юу ч хийх шаардлагагүй. Шинэчлэхийн өмнө нөөцөө авахыг
зөвлөе:

```bash
sudo /opt/reaction-trainer/deploy/backup.sh
```

Хөтөч талын файлууд `Cache-Control: no-cache`-тай тул багш нар хуудсаа
дахин ачаалахад шинэ хувилбар шууд хүрнэ.

---

## 10. ESP32-г холбох

1. Хайрцгийг асаахад `RT-Setup-XXXXXX` нэртэй WiFi цацна
   (нууц үг: `setup1234`).
2. Утас/компьютероо тэр сүлжээнд холбоход тохиргооны хуудас өөрөө нээгдэнэ
   (эсвэл `http://192.168.4.1`).
3. Тэнд дараахыг бөглөнө:
   - **WiFi** — сургуулийн сүлжээ, нууц үг
   - **Сервер** — `rtrainer.duckdns.org`, порт `443`, зам `/ws/device`, TLS ✓
4. Хуудсан дээр **ID** (`RT-A1B2C3`) болон **Key** харагдана — тэмдэглэж авна.
5. Хайрцаг дахин асаад WiFi-д холбогдоно.
6. Багш веб дээр **Төхөөрөмж → Шинэ хайрцаг холбох** хэсэгт ID, Key-г оруулна.

> Нэг хайрцгийг зөвхөн нэг аккаунтад холбоно. Өөр багш холбохыг хүсвэл
> эхний эзэмшигч нь «бүртгэлээс устгах» дарсны дараа л боломжтой.

> WiFi солих / тохиргоог устгах: хайрцгийн **BOOT** товчийг **5 секунд**
> дарж байхад бүх реле хоёр удаа тасхийнэ — WiFi мэдээлэл устаж, дахин
> `RT-Setup-…` цацна. **ID болон Key нь хэвээр үлдэнэ.**

---

## Асуудал шийдвэрлэх

| Шинж тэмдэг | Шалтгаан / засвар |
|---|---|
| `502 Bad Gateway` | Node унтарсан. `journalctl -u reaction-trainer -n 50` |
| Нэвтэрсэн ч буцаад нэвтрэх хуудас руу шиднэ | `SECURE_COOKIES=1` атал HTTP-ээр орж байна. HTTPS-ээр орно уу |
| Хайрцаг «холбогдоогүй» харагдана | `journalctl -u reaction-trainer -f` дээр `[device] … холбогдлоо` гарч байна уу? Гарахгүй бол ESP32 талын WiFi/домэйн буруу |
| `bad-key` алдаа | Хайрцгийн Key буруу бичигдсэн. Тохиргооны хуудаснаас дахин хуулна |
| Гэрчилгээ авахгүй байна | Домэйны A бичлэг буруу, эсвэл 80 порт хаалттай. `journalctl -u caddy -n 50` |
| Хайрцаг офлайн тоглосон тайлан ирэхгүй | Сүлжээ сэргэмэгц автоматаар илгээнэ. Хайрцгийн жагсаалтад «Хүлээж буй» баганаас харна |
