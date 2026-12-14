# ESP32 шарах заавар

Хоёр зам байна. Аль нэгийг сонгоно (хоёуланг хийх шаардлагагүй).

---

## Хамгийн эхэнд: холболт ба драйвер

1. ESP32-г **дата дамжуулдаг** USB кабелиар компьютерт залгана.
   (Зөвхөн цэнэглэдэг кабель бол COM порт гарч ирэхгүй!)
2. Төхөөрөмжийн менежерээс COM порт гарсан эсэхийг шалгана:

```bash
powershell -Command "[System.IO.Ports.SerialPort]::GetPortNames()"
```

`COM3`, `COM5` гэх мэт гарвал OK. Юу ч гарахгүй бол USB-Serial драйвер суулгана:

| Чип (ESP32 самбарын USB тал дээр бичээстэй) | Драйвер |
|---|---|
| CP2102 / CP2104 | Silicon Labs CP210x VCP Driver |
| CH340 / CH9102 | WCH CH341SER драйвер |

Драйвер суулгасны дараа USB-г салгаж дахин залгана.

---

## 1-р зам: PlatformIO (ЗӨВЛӨЖ БАЙНА)

Төслийн `platformio.ini` бэлэн байгаа тул **сан болон toolchain-ыг өөрөө татна**.

### Суулгах (нэг удаа)

> ✅ Энэ машин дээр **аль хэдийн суулгасан** (PlatformIO Core 6.1.19).
> Дахин суулгах шаардлагагүй.

```bash
python -m pip install --user platformio
```

`pio.exe` нь PATH дээр ороогүй тул командыг **`python -m platformio`** хэлбэрээр
дуудна. Хүсвэл PATH-д нэмж богиносгож болно (PowerShell, нэг удаа):

```powershell
$s = "$env:LOCALAPPDATA\Packages\PythonSoftwareFoundation.Python.3.13_qbz5n2kfra8p0\LocalCache\local-packages\Python313\Scripts"
[Environment]::SetEnvironmentVariable("PATH", "$([Environment]::GetEnvironmentVariable('PATH','User'));$s", "User")
```

(терминалаа дахин нээсний дараа `pio run -t upload` гэж бичиж болно)

### config.h тохируулах

Пин, серверийн анхны хаягийг `firmware/src/config.h`-ээс өөрчилнө. WiFi-г энд
бичих шаардлагагүй — шарсны дараа хайрцаг өөрөө hotspot цацаж тохируулна.

```c
#define DEFAULT_WS_HOST    "rtrainer.duckdns.org"
#define DEFAULT_WS_PORT    443
#define DEFAULT_WS_PATH    "/ws/device"
#define DEFAULT_WS_TLS     1
```

Домэйнгүй, зөвхөн public IP-гээр ажиллуулж байвал:

```c
#define DEFAULT_WS_HOST    "203.0.113.5"
#define DEFAULT_WS_PORT    8080     // Caddy ашиглавал 80
#define DEFAULT_WS_TLS     0        // шифрлэлтгүй
```

Пин солих бол `BTN_PIN` / `RELAY_PIN` массивыг засна. **Эхний 4 нь гар,
сүүлийн 4 нь хөл** гэсэн дараалал заавал хадгалагдана.

```c
static const uint8_t BTN_PIN[BTN_COUNT] = {
  32, 33, 25, 26,      // ГАР 1-4
  27, 14, 13,  4       // ХӨЛ 1-4
};
static const uint8_t RELAY_PIN[RELAY_COUNT] = {
  19, 18, 17, 16,      // ГАР 1-4
  23, 22, 21,  5       // ХӨЛ 1-4
};
```

> GPIO 6-11 ашиглаж болохгүй (флаш). GPIO 34-39 зөвхөн оролт, pull-up байхгүй.

### Хөрвүүлж шарах

```bash
cd firmware
python -m platformio run -t upload
```

Эхний удаа ESP32-ийн toolchain (~200MB) татагдана — 5-10 минут болно.
Зөвхөн хөрвүүлж шалгах (ESP32 залгалгүйгээр):

```bash
python -m platformio run
```

### Serial monitor-оор шалгах

```bash
python -m platformio device monitor -b 115200
```

Эхний удаа (WiFi тохируулаагүй бол):

```
┌──────────────────────────────────────────┐
│  Reaction Trainer  firmware 3.0.0        │
│  ID  : RT-A1B2C3                         │
│  KEY : K7M2PQR9TXYZ4WNA6BCD8EFH          │
└──────────────────────────────────────────┘
WiFi тохиргоо байхгүй — тохиргооны горимд оров
AP: RT-Setup-A1B2C3   нууц үг: setup1234
```

**ID ба KEY-г тэмдэглэж ав** — багшийн аккаунтад холбоход хэрэгтэй.

Тохируулсны дараа:

```
WiFi: холбогдлоо  192.168.1.42  rssi=-48
WS: wss://rtrainer.duckdns.org/ws/device
WS: нэвтэрлээ.  холбогдсон=true
```

---

## 2-р зам: Arduino IDE (аль хэдийн суусан байгаа)

`firmware/arduino/ReactionTrainer/` фолдер бэлэн байгаа.

### 2.1 ESP32 самбарыг нэмэх (нэг удаа)

1. Arduino IDE → **File → Preferences**
2. *Additional boards manager URLs* талбарт нэмнэ:
   ```
   https://espressif.github.io/arduino-esp32/package_esp32_index.json
   ```
3. **Tools → Board → Boards Manager** → `esp32` хайж, *esp32 by Espressif Systems*-г суулгана.

### 2.2 Сангууд суулгах (нэг удаа)

**Tools → Manage Libraries** дотроос:

| Сан | Зохиогч |
|-----|---------|
| `WebSockets` | Markus Sattler |
| `ArduinoJson` | Benoit Blanchon (7.x хувилбар) |

### 2.3 Эх кодыг хуулах

`arduino/` доторх файлууд нь `src/` доторхын **хуулбар**. Шарахын өмнө заавал
дахин хуулна:

```powershell
cd firmware
./sync-arduino.ps1
```

Скрипт нь `src/*.h` ба `*.cpp`-г `arduino/ReactionTrainer/` рүү хуулж,
`main.cpp`-г `ReactionTrainer.ino` болгож нэрлэнэ (хуучин хуулбарыг эхлээд
цэвэрлэнэ). **`src/` дотор өөрчлөлт хийх бүрт дахин ажиллуулна.**

### 2.4 Sketch нээх

**File → Open** →
`reaction-trainer/firmware/arduino/ReactionTrainer/ReactionTrainer.ino`

### 2.5 Самбар сонгож шарах

- **Tools → Board → ESP32 Arduino → ESP32 Dev Module**
- **Tools → Partition Scheme → Default 4MB with spiffs (1.2MB APP/1.5MB SPIFFS)**
  (офлайн тайлан хадгалах LittleFS хэсэг хэрэгтэй)

  > Энэ сонголтоор програм нь APP хэсгийн **~93%**-ийг эзэлнэ — багтана, гэхдээ
  > зай бага. Хожим код нэмээд `Sketch too big` гэж гарвал
  > **No OTA (2MB APP/2MB SPIFFS)** болгоно. OTA шинэчлэлт ашигладаггүй тул
  > алдах зүйлгүй.
- **Tools → Port → COM…** (өөрийн порт)
- **Upload Speed:** 921600 (амжилтгүй бол 115200 болгоно)
- **→ (Upload)** товч дарна

---

## Шарах үед гарах түгээмэл алдаа

| Алдаа | Шийдэл |
|-------|--------|
| `Failed to connect to ESP32: Timed out waiting for packet header` | **BOOT** товчийг дарж барьж байгаад Upload эхлэх үед 2-3 сек барина, дараа нь сулла |
| `A fatal error occurred: Could not open COM3` | Serial monitor эсвэл өөр программ портыг эзэлж байна — хаа |
| COM порт огт гарахгүй | Дата кабель биш байна, эсвэл CP210x/CH340 драйвер алга |
| Хөрвүүлэлт дээр `WebSocketsClient.h: No such file` | Сан суугаагүй — дээрх 2.2-г хий |
| Шарсан ч LED хурдан анивчсаар байна | WiFi олдохгүй байна. BOOT товчийг 5 сек дарж дахин тохируулна |
| `RT-Setup-…` сүлжээ харагдахгүй | ESP32 тэжээлгүй, эсвэл WiFi аль хэдийн тохируулагдсан (тэгвэл LED удаан анивчина) |
| LED дунд хурдтай (400 мс) анивчсаар | Сервер рүү хүрэхгүй байна — домэйн, порт, TLS тохиргоог шалгана |
| Сериал дээр `bad-key` | Key буруу. Багш «бүртгэлээс устгах» хийгээд дахин холбоно |
| `LittleFS mount failed` | Partition Scheme буруу — «Default 4MB with spiffs» сонгоно |
| `'ESP_MAC_WIFI_STA' was not declared` | Хуучин эх код. `./sync-arduino.ps1`-ийг дахин ажиллуулна |
| `Sketch too big` | Partition Scheme → «No OTA (2MB APP/2MB SPIFFS)» |

---

## Шарсны дараа шалгах

1. ESP32 асахад **8 реле дараалан нэг удаа тачигнана** — холболт зөв гэсэн үг.
   Дараа нь **товч дарахад харгалзах гэрэл нь шууд асна** (чөлөөт горим) —
   WiFi тохируулаагүй, сервер байхгүй ч ажиллана. Товч/реле бүрийг нэг нэгээр
   нь шалгахад хамгийн хурдан арга.
2. Сериал монитор дээр **ID ба KEY** хэвлэгдэнэ — тэмдэглэж ав.
3. Онбоорд LED:

| Хэлбэр | Утга |
|---|---|
| Хоёр богино цохилт, 1.6 сек тутам | Тохиргооны hotspot цацаж байна |
| Маш хурдан (150 мс) | WiFi хайж байна |
| Дунд хурд (400 мс) | Сервертэй холбогдож, нэвтэрч байна |
| Удаан (1.2 сек) | **Бэлэн** — сервертэй холбоотой |
| Тогтмол асаалттай | Үе явж байна |
| Хоёр богино цохилт, 2 сек тутам | Офлайн — тайлан хадгалж байна |

4. Утсаараа `RT-Setup-…` сүлжээнд холбогдож (нууц үг `setup1234`),
   WiFi болон серверийн хаягаа оруулна.
5. Веб дээр **Төхөөрөмж** табаас ID, Key-гээр холбоно. «Бэлэн» ногоон болвол
   бүх зүйл ажиллаж байна.
6. **Гэрэл шалгах** товчоор реле бүрийг нэг нэгээр нь шалгана.

---

## WiFi-г дахин тохируулах

BOOT товчийг **5 секунд** дарна:

- 1 секундээс хойш LED чичирч эхэлнэ (анхааруулга — одоо суллавал юу ч болохгүй)
- 5 секунд болоход **бүх реле хоёр удаа тасхийж**, WiFi устаад дахин асна

> **ID ба KEY устахгүй.** Багшийн аккаунт дээрх холболт хэвээр үлдэнэ.
