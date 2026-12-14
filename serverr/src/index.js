import './env.js';                       // хамгийн эхэнд .env-г ачаална

import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { router } from './routes.js';
import { hub } from './hub.js';
import { DB_FILE, log, db } from './db.js';
import { attachUser, pruneSessions } from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, '..', 'public');

const PORT = Number(process.env.PORT) || 8080;
// Public сервер дээр reverse proxy (Caddy/nginx) ард ажиллана тул
// зөвхөн localhost дээр сонсоход хангалттай. Шууд интернэтэд гаргах бол
// HOST=0.0.0.0 болгоно.
const HOST = process.env.HOST || '127.0.0.1';
const BEHIND_PROXY = process.env.TRUST_PROXY !== '0';
const PUBLIC_URL = process.env.PUBLIC_URL || `http://localhost:${PORT}`;

const app = express();
if (BEHIND_PROXY) app.set('trust proxy', 1);   // X-Forwarded-For/Proto-г хүндэтгэнэ

app.use(express.json({ limit: '2mb' }));

// --- Аюулгүй байдлын толгойнууд ---------------------------------------------
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  if (req.path.startsWith('/api')) res.setHeader('Cache-Control', 'no-store');
  next();
});

app.use(attachUser);                     // req.user — cookie-гээс
app.use('/api', router);

app.use(express.static(PUBLIC, {
  setHeaders: (res, file) => {
    // Энэ төсөлд build алхам байхгүй тул файлын нэр хэзээ ч өөрчлөгддөггүй.
    // Тиймээс HTML/JS/CSS-ийг кэшлэхгүй: ETag-аар л шалгана (ихэнхдээ 304,
    // хямд). Ингэснээр шинэчлэл хийсний дараа багш нар хуучин кодоор
    // ажиллахгүй. Фонт, зураг зэрэг нэр нь тогтвортой файлыг удаан кэшлэнэ.
    if (/\.(html|js|css)$/i.test(file)) res.setHeader('Cache-Control', 'no-cache');
    else res.setHeader('Cache-Control', 'public, max-age=604800');
  },
}));

app.use((req, res) => {
  if (req.path.startsWith('/api')) return res.status(404).json({ ok: false, error: 'Олдсонгүй' });
  res.status(404).sendFile(path.join(PUBLIC, 'index.html'));
});

const server = http.createServer(app);
hub.attach(server);                      // /ws/device (ESP32) + /ws/ui (хөтөч)

// Хугацаа дууссан нэвтрэлтийг цэвэрлэх
setInterval(() => {
  const n = pruneSessions();
  if (n) console.log(`[auth] ${n} хугацаа дууссан нэвтрэлт цэвэрлэгдлээ`);
}, 6 * 3600e3).unref();

server.listen(PORT, HOST, () => {
  const teachers = db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role='teacher'`).get().c;
  const devices = db.prepare('SELECT COUNT(*) AS c FROM devices').get().c;

  console.log('');
  console.log('  ┌───────────────────────────────────────────────────────────┐');
  console.log('  │  Reaction Trainer  --  сервер ажиллаж эхэллээ             │');
  console.log('  └───────────────────────────────────────────────────────────┘');
  console.log(`   Сонсож байна : ${HOST}:${PORT}`);
  console.log(`   Нийтийн хаяг : ${PUBLIC_URL}`);
  console.log(`   Төхөөрөмж    : ${PUBLIC_URL.replace(/^http/, 'ws')}/ws/device`);
  console.log(`   DB           : ${DB_FILE}`);
  console.log(`   Багш: ${teachers}   Төхөөрөмж: ${devices}`);
  if (!teachers) {
    console.log('');
    console.log('   ⚠  Багшийн аккаунт байхгүй. Хуудсаа нээж бүртгүүлнэ үү.');
  }
  console.log('');
  log({ message: `Сервер ${PORT} порт дээр ажиллаж эхэллээ` });
});

const shutdown = () => {
  console.log('\nЗогсож байна...');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
