#include "provision.h"
#include "config.h"
#include "io.h"
#include <WiFi.h>
#include <WebServer.h>
#include <DNSServer.h>

namespace {

WebServer  http(SETUP_HTTP_PORT);
DNSServer  dns;
Identity   ident;
NetConfig  cur;
bool       didSave = false;
String     scanHtml = "";
uint32_t   scanAt = 0;

String esc(const String& s) {
  String o;
  o.reserve(s.length() + 8);
  for (size_t i = 0; i < s.length(); i++) {
    char c = s[i];
    if      (c == '&')  o += F("&amp;");
    else if (c == '<')  o += F("&lt;");
    else if (c == '>')  o += F("&gt;");
    else if (c == '"')  o += F("&quot;");
    else if (c == '\'') o += F("&#39;");
    else                o += c;
  }
  return o;
}

/** WiFi сканнердаж сонголтын жагсаалт бэлдэнэ. */
void refreshScan() {
  int n = WiFi.scanNetworks(false, true);
  String o;
  o.reserve(512);
  if (n <= 0) {
    o = F("<option value=\"\">— сүлжээ олдсонгүй —</option>");
  } else {
    o = F("<option value=\"\">— сонгоно уу —</option>");
    for (int i = 0; i < n && i < 25; i++) {
      String ss = WiFi.SSID(i);
      if (ss.length() == 0) continue;
      int bars = map(constrain(WiFi.RSSI(i), -90, -50), -90, -50, 1, 4);
      o += F("<option value=\"");
      o += esc(ss);
      o += F("\">");
      o += esc(ss);
      o += F("  ");
      for (int b = 0; b < 4; b++) o += (b < bars) ? F("▮") : F("▯");
      if (WiFi.encryptionType(i) == WIFI_AUTH_OPEN) o += F("  (нээлттэй)");
      o += F("</option>");
    }
  }
  WiFi.scanDelete();
  scanHtml = o;
  scanAt = millis();
}

const char PAGE_HEAD[] PROGMEM = R"HTML(<!DOCTYPE html><html lang="mn"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Тохиргоо</title><style>
*{box-sizing:border-box}
body{margin:0;padding:1.2rem;background:#F6EFE3;color:#3A2C21;
 font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.w{max-width:30rem;margin:0 auto}
h1{font-size:1.4rem;margin:.2rem 0 1rem}
.card{background:#FFFBF4;border:1px solid #DFCDB2;border-radius:14px;
 padding:1rem 1.1rem;margin-bottom:1rem}
.id{background:#EADCC6;border-radius:10px;padding:.8rem 1rem;margin-bottom:1rem}
.id b{display:block;font-size:.8rem;color:#8C7A66;font-weight:600;
 margin-bottom:.1rem}
.id code{font:700 1.15rem/1.3 ui-monospace,Menlo,Consolas,monospace;
 word-break:break-all;color:#3A2C21}
label{display:block;font-weight:600;font-size:.9rem;margin:.9rem 0 .25rem}
input,select{width:100%;padding:.65rem .7rem;border:1px solid #DFCDB2;
 border-radius:9px;background:#fff;font-size:1rem;color:#3A2C21}
.row{display:flex;gap:.6rem}.row>*{flex:1}
.chk{display:flex;align-items:center;gap:.5rem;margin-top:.9rem;font-weight:600}
.chk input{width:auto}
button{width:100%;margin-top:1.2rem;padding:.9rem;border:0;border-radius:11px;
 background:#7E9442;color:#FFF8EA;font-size:1.1rem;font-weight:700;cursor:pointer}
button:active{background:#6B7F38}
p.hint{color:#8C7A66;font-size:.85rem;margin:.4rem 0 0}
.ok{text-align:center;padding:2rem 1rem}
.ok .big{font-size:3rem;line-height:1}
</style></head><body><div class="w">)HTML";

void handleRoot() {
  if (scanHtml.length() == 0 || millis() - scanAt > 30000) refreshScan();

  String p;
  p.reserve(4096);
  p += FPSTR(PAGE_HEAD);
  p += F("<h1>Төхөөрөмжийн тохиргоо</h1>");

  p += F("<div class=\"id\"><b>ТӨХӨӨРӨМЖИЙН ID</b><code>");
  p += esc(ident.id);
  p += F("</code></div><div class=\"id\"><b>KEY</b><code>");
  p += esc(ident.key);
  p += F("</code></div>");
  p += F("<p class=\"hint\" style=\"margin:-.5rem 0 1rem\">Эдгээр хоёрыг багшийн "
         "хуудсан дээр оруулж төхөөрөмжөө бүртгэнэ. Key-г хуваалцахгүй байна уу.</p>");

  p += F("<form class=\"card\" method=\"POST\" action=\"/save\">");

  p += F("<label for=\"ssid\">WiFi сүлжээ</label><select id=\"ssid\" name=\"ssid\">");
  p += scanHtml;
  p += F("</select>");

  p += F("<label for=\"ssid2\">…эсвэл нэрийг гараар бичих</label>"
         "<input id=\"ssid2\" name=\"ssid2\" placeholder=\"Нуусан сүлжээний нэр\" value=\"");
  p += esc(cur.ssid);
  p += F("\">");

  p += F("<label for=\"pass\">WiFi нууц үг</label>"
         "<input id=\"pass\" name=\"pass\" type=\"password\" placeholder=\"нээлттэй бол хоосон\">");

  p += F("<label for=\"host\">Серверийн хаяг</label>"
         "<input id=\"host\" name=\"host\" value=\"");
  p += esc(cur.host);
  p += F("\" placeholder=\"rtrainer.duckdns.org\">");

  p += F("<div class=\"row\"><div><label for=\"port\">Порт</label>"
         "<input id=\"port\" name=\"port\" type=\"number\" min=\"1\" max=\"65535\" value=\"");
  p += String(cur.port);
  p += F("\"></div><div><label for=\"path\">Зам</label>"
         "<input id=\"path\" name=\"path\" value=\"");
  p += esc(cur.path);
  p += F("\"></div></div>");

  p += F("<label class=\"chk\"><input type=\"checkbox\" name=\"tls\" value=\"1\"");
  if (cur.tls) p += F(" checked");
  p += F("> HTTPS / WSS ашиглах</label>");
  p += F("<p class=\"hint\">Интернэтээр холбогдож байгаа бол заавал асаалттай байх ёстой.</p>");

  p += F("<button type=\"submit\">Хадгалаад дахин асаах</button>");
  p += F("</form>");

  p += F("<p class=\"hint\">WiFi-гаа дараа солих бол BOOT товчийг 5 секунд дарна — "
         "хадгалсан сүлжээ устаж, энэ хуудас дахин нээгдэнэ.</p>");
  p += F("</div></body></html>");

  http.send(200, "text/html; charset=utf-8", p);
}

void handleSave() {
  NetConfig c = cur;
  String s1 = http.arg("ssid");
  String s2 = http.arg("ssid2");
  c.ssid = s1.length() ? s1 : s2;
  c.pass = http.arg("pass");
  String h = http.arg("host");
  if (h.length()) c.host = h;
  String pt = http.arg("port");
  if (pt.length()) {
    long v = pt.toInt();
    if (v > 0 && v < 65536) c.port = (uint16_t)v;
  }
  String pa = http.arg("path");
  if (pa.length()) c.path = pa.startsWith("/") ? pa : ("/" + pa);
  c.tls = (http.arg("tls") == "1");

  if (c.ssid.length() == 0) {
    http.send(400, "text/html; charset=utf-8",
              "<meta charset=utf-8><p style='font:16px sans-serif;padding:2rem'>"
              "WiFi сүлжээгээ сонгоно уу. <a href='/'>Буцах</a></p>");
    return;
  }

  store::saveNetConfig(c);
  didSave = true;

  String p;
  p += FPSTR(PAGE_HEAD);
  p += F("<div class=\"card ok\"><div class=\"big\">✓</div>"
         "<h1>Хадгаллаа</h1><p>Төхөөрөмж дахин асч <b>");
  p += esc(c.ssid);
  p += F("</b> сүлжээнд холбогдоно.</p>"
         "<p class=\"hint\">Энэ hotspot хаагдана. Та өөрийн сүлжээндээ "
         "буцаж холбогдоно уу.</p></div></div></body></html>");
  http.send(200, "text/html; charset=utf-8", p);
}

void handleNotFound() {
  // Captive portal — ямар ч хаягийг тохиргооны хуудас руу
  http.sendHeader("Location", String("http://") + WiFi.softAPIP().toString() + "/", true);
  http.send(302, "text/plain", "");
}

}  // namespace

namespace provision {

void begin(const Identity& id, const NetConfig& current) {
  ident = id;
  cur   = current;
  if (cur.host.length() == 0) cur.host = DEFAULT_WS_HOST;
  if (cur.port == 0)          cur.port = DEFAULT_WS_PORT;
  if (cur.path.length() == 0) cur.path = DEFAULT_WS_PATH;

  String ssid = String(SETUP_AP_PREFIX) + ident.id.substring(3);  // "RT-" хассан

  WiFi.mode(WIFI_AP_STA);          // STA нь сканнердахад хэрэгтэй
  WiFi.softAPConfig(SETUP_AP_IP, SETUP_AP_IP, IPAddress(255, 255, 255, 0));
  WiFi.softAP(ssid.c_str(), strlen(SETUP_AP_PASS) >= 8 ? SETUP_AP_PASS : nullptr);

  dns.start(53, "*", WiFi.softAPIP());

  http.on("/", HTTP_GET, handleRoot);
  http.on("/save", HTTP_POST, handleSave);
  http.onNotFound(handleNotFound);
  http.begin();

  io::ledMode(io::LED_SETUP);

  Serial.println();
  Serial.println(F("=============================================="));
  Serial.println(F("  ТОХИРГООНЫ ГОРИМ"));
  Serial.printf ("  Hotspot : %s\n", ssid.c_str());
  Serial.printf ("  Nuuts ug: %s\n", SETUP_AP_PASS);
  Serial.printf ("  Hayag   : http://%s/\n", WiFi.softAPIP().toString().c_str());
  Serial.println(F("----------------------------------------------"));
  Serial.printf ("  ID  : %s\n", ident.id.c_str());
  Serial.printf ("  KEY : %s\n", ident.key.c_str());
  Serial.println(F("=============================================="));
}

void tick() {
  dns.processNextRequest();
  http.handleClient();
}

bool saved() { return didSave; }

}  // namespace provision
