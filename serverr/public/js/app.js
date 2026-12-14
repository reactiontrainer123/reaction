// ===========================================================================
//  Багшийн апп эхлүүлэгч: нэвтрэлт, табууд, WebSocket холболт
// ===========================================================================
import { $, $$, bus, state, toast, requireUser, logout, esc, api } from './core.js';
import { initGame } from './game.js';
import {
  loadDevices, initDevices,
  loadPlayers, initPlayers,
  loadHistory, initHistory,
  loadStats, initStats,
  loadLogs, initLogs,
} from './views.js';

// ------------------------------------------------------------------- табууд
const LOADERS = {
  devices: loadDevices,
  players: loadPlayers,
  history: loadHistory,
  stats: loadStats,
  logs: loadLogs,
};
let currentTab = 'game';

function showTab(name) {
  currentTab = name;
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  $$('.tabpanel').forEach((p) => p.classList.toggle('active', p.id === `tab-${name}`));
  LOADERS[name]?.().catch((e) => toast(e.message, 'err'));
}

// -------------------------------------------------------------- WebSocket
let ws;
let wsRetry = 0;

function setWsPill(txt, cls) {
  const el = $('#wsPill');
  el.textContent = txt;
  el.className = `pill ${cls}`;
}

function connectWs() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws/ui`);

  ws.onopen = () => { wsRetry = 0; setWsPill('Холбогдсон', 'pill-on'); };

  ws.onmessage = (ev) => {
    let m;
    try { m = JSON.parse(ev.data); } catch { return; }
    // Сервер UI рүү `type`, хайрцаг руу `t` гэж бичдэг — хоёуланг хүлээж авна
    const type = m.type || m.t;
    if (!type) return;
    // Анхны мэндчилгээ дотор төхөөрөмжийн жагсаалт ирдэг
    if (type === 'hello' && m.devices) bus.emit('devices', { devices: m.devices });
    bus.emit(type, m);
  };

  ws.onclose = async () => {
    setWsPill('Холболт тасарсан', 'pill-off');
    wsRetry = Math.min(wsRetry + 1, 10);

    // Гурав дахь удаа амжилтгүй болбол нэвтрэлт дууссан эсэхийг шалгана.
    // (Сервер /ws/ui-г 401-ээр татгалздаг тул хаалтын код ирдэггүй.)
    if (wsRetry === 3) {
      try {
        const r = await fetch('/api/auth/me');
        const d = await r.json();
        if (!d.user) { location.href = 'login.html'; return; }
      } catch { /* сервер унтарсан байж магадгүй — дахин оролдоно */ }
    }
    setTimeout(connectWs, 500 * wsRetry);
  };
  ws.onerror = () => ws.close();
}

// ------------------------------- хайрцгийн гэрэл шалгах товчнууд (нэмэлт)
function wireRelayTests() {
  $$('[data-test]').forEach((b) => b.addEventListener('click', async () => {
    if (!state.deviceId) { toast('Эхлээд төхөөрөмжөө сонгоно уу', 'err'); return; }
    try {
      await api.post(`/devices/${state.deviceId}/test`, {
        mask: Number(b.dataset.test), ms: 700,
      });
      toast('Шалгаж байна…', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  }));
}

// ------------------------------------------------------------------- эхлэл
async function main() {
  const user = await requireUser('teacher');
  if (!user) return;                       // login.html руу шилжсэн
  $('#meName').textContent = user.name || user.login;
  $('#btnLogout').addEventListener('click', logout);

  $$('[data-tab]').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));

  initDevices();
  initPlayers();
  initHistory();
  initStats();
  initLogs();
  wireRelayTests();

  try {
    await initGame();
    await loadPlayers();
  } catch (e) {
    toast(`Ачаалахад алдаа: ${e.message}`, 'err');
    console.error(e);
  }

  connectWs();

  // Тоглолт дуусмагц холбогдох табуудыг шинэчлэх
  bus.on('data_changed', () => {
    loadPlayers().catch(() => {});
    if (currentTab === 'history') loadHistory().catch(() => {});
    if (currentTab === 'stats') loadStats().catch(() => {});
    if (currentTab === 'logs') loadLogs().catch(() => {});
  });

  window.addEventListener('resize', () => {
    if (currentTab === 'stats') loadStats().catch(() => {});
  });
}

main();
