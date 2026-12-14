// ===========================================================================
//  "Тоглох" таб
//
//  v3-ийн гол ялгаа: хэмжилт нь үе явж байхад ИРЭХГҮЙ. Хайрцаг бүх цагийг
//  үе дуусмагц НЭГ УДАА илгээдэг болсон. Тул явцын хугацаанд зөвхөн
//  "хэд дэх алхам" гэдгийг харуулж, үр дүнг дуусмагц бүтнээр нээнэ.
//
//  Багш нэг удаад НЭГ төхөөрөмж ашиглана — дээд талын мөрнөөс сонгоно.
// ===========================================================================
import {
  $, $$, api, bus, state, toast, fillSelect, device,
  fmtS, fmtSec, fmtPct, btnsLabel, padChips, esc,
  maskToButtons, btnLabel, isFoot, padColorIndex, limbLabel, levelLabel,
} from './core.js';
import { lineChart } from './chart.js';
import { initAudio, unlockAudio, playTargets, audioState } from './audio.js';

let live = null;
let selectedLevel = 1;
let selectedLimb = 'hand';

const E = {};
function cacheEls() {
  Object.assign(E, {
    board: $('#board'), lampsHand: $('#lampsHand'), lampsFoot: $('#lampsFoot'),
    beads: $('#beads'),
    devSel: $('#devSel'), devDot: $('#devDot'), devInfo: $('#devInfo'),
    player: $('#cfgPlayer'), levelCards: $('#levelCards'), limbSeg: $('#limbSeg'),
    mode: $('#cfgMode'), pattern: $('#cfgPattern'),
    customWrap: $('#customWrap'), custom: $('#cfgCustom'),
    steps: $('#cfgSteps'), gap: $('#cfgGap'), timeout: $('#cfgTimeout'),
    countdown: $('#cfgCountdown'), mixWrap: $('#mixWrap'), mix: $('#cfgMix'), mixVal: $('#mixVal'),
    preview: $('#btnPreview'), seqPreview: $('#seqPreview'),
    prepInfo: $('#prepInfo'), boardState: $('#boardState'),
    start: $('#btnStart'), stop: $('#btnStop'), test: $('#btnTest'),
    stProgress: $('#stProgress'), stAvg: $('#stAvg'), stAvgLabel: $('#stAvgLabel'),
    stBest: $('#stBest'), stWrong: $('#stWrong'), stElapsed: $('#stElapsed'),
    liveChart: $('#liveChart'), liveBody: $('#liveBody'),
    audio: $('#cfgAudio'), audioNote: $('#audioNote'), cueLabel: $('#cueLabel'),
  });
}

const setNotice = (html, kind = '') => {
  E.prepInfo.className = `notice ${kind}`;
  E.prepInfo.innerHTML = html;
};

// ============================================================ САМБАР
function lampHtml(i) {
  return `<div class="lamp" id="lamp${i}" data-pad="${padColorIndex(i)}" ` +
         `data-limb="${isFoot(i) ? 'foot' : 'hand'}">${btnLabel(i)}</div>`;
}
function renderLamps() {
  E.lampsHand.innerHTML = [0, 1, 2, 3].map(lampHtml).join('');
  E.lampsFoot.innerHTML = [4, 5, 6, 7].map(lampHtml).join('');
}
const lamp = (i) => $(`#lamp${i}`);
function lampsOff() {
  for (let i = 0; i < 8; i++) { const l = lamp(i); if (l) l.className = 'lamp'; }
  // data-* шинжүүд className-ээр дарагдахгүй байхыг баталгаажуулна
  renderLampAttrs();
}
function renderLampAttrs() {
  for (let i = 0; i < 8; i++) {
    const l = lamp(i);
    if (!l) continue;
    l.dataset.pad = String(padColorIndex(i));
    l.dataset.limb = isFoot(i) ? 'foot' : 'hand';
  }
}

/** Алхам бүрт нэг сувс. Хэт олон бол энгийн зураас болгоно. */
function renderBeads(total) {
  if (!total) { E.beads.className = 'beads'; E.beads.innerHTML = ''; return; }
  if (total <= 60) {
    E.beads.className = 'beads';
    E.beads.innerHTML = Array.from({ length: total },
      (_, i) => `<span class="bead" style="--i:${i}"></span>`).join('');
  } else {
    E.beads.className = 'beadbar';
    E.beads.innerHTML = '<i></i>';
  }
}
function markBeadProgress(doneIdx, total) {
  if (E.beads.classList.contains('beadbar')) {
    const bar = E.beads.querySelector('i');
    if (bar) bar.style.width = `${(doneIdx / total) * 100}%`;
    return;
  }
  for (let i = 0; i < E.beads.children.length; i++) {
    const b = E.beads.children[i];
    b.className = i < doneIdx ? 'bead done' : (i === doneIdx ? 'bead now' : 'bead');
  }
}
function markBeadsFinal(steps) {
  if (E.beads.classList.contains('beadbar')) {
    const bar = E.beads.querySelector('i');
    if (bar) bar.style.width = '100%';
    return;
  }
  steps.forEach((s, i) => {
    const b = E.beads.children[i];
    if (b) b.className = `bead ${s.result === 'hit' ? 'done' : 'miss'}`;
  });
}

// ============================================================ ТӨХӨӨРӨМЖ
function renderDevices() {
  const list = state.devices;
  fillSelect(E.devSel, list.map((d) => ({
    id: d.deviceId,
    name: `${d.name || d.deviceId}${d.online ? '' : '  (холбогдоогүй)'}`,
  })), { placeholder: list.length ? null : '— төхөөрөмж байхгүй —' });

  if (list.length && !list.some((d) => d.deviceId === state.deviceId)) {
    state.deviceId = list[0].deviceId;
  }
  if (!list.length) state.deviceId = null;
  if (state.deviceId) E.devSel.value = state.deviceId;
  localStorage.setItem('rt_device', state.deviceId || '');
  syncDeviceUi();
}

function syncDeviceUi() {
  const d = device();
  const running = d && (d.state === 'running' || d.state === 'countdown');

  E.devDot.className = `dot ${d?.online ? (running ? 'run' : 'on') : ''}`;
  if (!state.devices.length) {
    E.devInfo.textContent = 'Төхөөрөмж холбоогүй байна.';
  } else if (!d) {
    E.devInfo.textContent = '';
  } else if (!d.online) {
    E.devInfo.textContent = 'Сүлжээнд холбогдоогүй';
  } else {
    const q = d.queued ? ` · ${d.queued} тайлан хүлээж байна` : '';
    E.devInfo.textContent = (running ? 'Тоглож байна' : 'Бэлэн') +
      (d.rssi ? ` · сигнал ${d.rssi} dBm` : '') + q;
  }

  const canStart = !!d?.online && !running && !state.activeSession;
  E.start.disabled = !canStart;
  E.stop.disabled = !running;
  if (E.test) E.test.disabled = !d?.online || running;

  if (!d?.online && !E.board.classList.contains('is-done')) {
    E.boardState.textContent = state.devices.length
      ? 'Төхөөрөмж сүлжээнд холбогдоогүй.'
      : 'Төхөөрөмжөө «Төхөөрөмж» хэсгээс холбоно уу.';
    if (state.devices.length) {
      setNotice('Төхөөрөмж сүлжээнд холбогдоогүй байна. Тэжээл болон WiFi-г шалгана уу. ' +
                'Сүлжээгүй үед хайрцаг дээр ГАР-1 товчийг 2 секунд дарвал офлайн тоглож, ' +
                'дараа нь үр дүн автоматаар ирнэ.', 'warn');
    } else {
      setNotice('Эхлээд төхөөрөмжөө бүртгэнэ үү — «Төхөөрөмж» таб.', 'warn');
    }
  } else if (canStart && !E.board.classList.contains('is-done')) {
    setNotice('Төхөөрөмж бэлэн. Тоглогчоо сонгоод «Эхлүүлэх» дарна уу.', 'ok');
    E.boardState.textContent = 'Бэлэн байна.';
  }
}

// ============================================================ ТОХИРГОО
const LEVEL_DOTS = { single: ['a'], pair: ['a', 'b'], mixed: ['a', 'b', ''] };
function dotsFor(mode) {
  const on = LEVEL_DOTS[mode] || ['a'];
  return `<span class="lvdots">${[0, 1, 2, 3].map((i) => `<i class="${on[i] ?? ''}"></i>`).join('')}</span>`;
}

function renderLevelCards() {
  E.levelCards.innerHTML = state.levels
    .map((l) => `
      <button type="button" class="lvcard ${l.id === selectedLevel ? 'sel' : ''}" data-level="${l.id}">
        ${dotsFor(l.mode)}
        <span><b>${esc(l.short || l.name)}</b><small>${esc(l.desc)}</small></span>
      </button>`)
    .join('');
  $$('.lvcard', E.levelCards).forEach((b) =>
    b.addEventListener('click', () => applyLevel(Number(b.dataset.level))));
}

function renderLimbSeg() {
  E.limbSeg.innerHTML = state.limbs
    .map((l) => `<button type="button" data-limb="${l.id}" ` +
                `aria-pressed="${l.id === selectedLimb}">${esc(l.label)}</button>`)
    .join('');
  $$('button', E.limbSeg).forEach((b) =>
    b.addEventListener('click', () => { selectedLimb = b.dataset.limb; renderLimbSeg(); hintLimb(); }));
}

/** Сонгосон мөчийн товчнуудыг самбар дээр онцолно. */
function hintLimb() {
  localStorage.setItem('rt_limb', selectedLimb);
  for (let i = 0; i < 8; i++) {
    const l = lamp(i);
    if (!l) continue;
    const used = selectedLimb === 'both'
      || (selectedLimb === 'hand' && !isFoot(i))
      || (selectedLimb === 'foot' && isFoot(i));
    l.style.opacity = used ? '' : '.38';
  }
}

function applyLevel(id) {
  selectedLevel = id;
  const l = state.levels.find((x) => x.id === id);
  if (l) {
    E.mode.value = l.mode;
    E.steps.value = l.steps;
    E.gap.value = l.gapMs;
    E.timeout.value = l.timeoutMs;
  }
  renderLevelCards();
  syncVisibility();
}

/** Чеклэлт = ДУУ горим; чеклээгүй = ГЭРЭЛ горим */
function cueMode() { return E.audio.checked ? 'sound' : 'light'; }

function syncCue() {
  const sound = E.audio.checked;
  audioState.enabled = sound;
  E.cueLabel.innerHTML = sound
    ? '<b>Дуугаар дохиолох.</b> Гэрэл асахгүй — хүүхэд товчны дууг сонсоод таана.'
    : '<b>Гэрлээр дохиолох.</b> Хайрцгийн гэрэл асна, дуу гарахгүй.';
  E.audioNote.hidden = !sound;
}

function syncVisibility() {
  E.customWrap.hidden = E.pattern.value !== 'custom';
  E.mixWrap.hidden = E.mode.value !== 'mixed' || E.pattern.value === 'custom';
  E.mixVal.textContent = `${E.mix.value}%`;
  syncCue();
}

function readConfig() {
  return {
    deviceId: state.deviceId,
    playerId: Number(E.player.value) || null,
    level: selectedLevel,
    limb: selectedLimb,
    mode: E.mode.value,
    pattern: E.pattern.value,
    steps: Number(E.steps.value),
    gapMs: Number(E.gap.value),
    timeoutMs: Number(E.timeout.value),
    countdownMs: Number(E.countdown.value),
    mixPairRatio: Number(E.mix.value) / 100,
    customSeq: E.custom.value,
    cueMode: cueMode(),
  };
}

function renderSeq(steps) {
  E.seqPreview.innerHTML = steps
    .map((s) => {
      const btns = s.buttons || s;
      return `<span class="chip ${btns.length > 1 ? 'pair' : ''}">${
        (s.i ?? 0) + 1}<b> ${esc(btnsLabel(btns))}</b></span>`;
    })
    .join('');
}

// ============================================================ ҮЙЛДЭЛ
async function doPreview() {
  try {
    const r = await api.post('/sequence/preview', readConfig());
    renderSeq(r.steps);
    toast(`${r.steps.length} алхмын дараалал`, 'ok');
  } catch (e) { toast(e.message, 'err'); }
}

async function doTest() {
  if (!state.deviceId) return;
  try {
    await api.post(`/devices/${state.deviceId}/test`, { mask: 0xff, ms: 350 });
    toast('Бүх реле шалгаж байна', 'ok');
  } catch (e) { toast(e.message, 'err'); }
}

/** Ганц товчоор эхлүүлнэ: тохиргоог хайрцаг руу илгээгээд шууд эхлүүлнэ. */
async function doStart() {
  const cfg = readConfig();
  if (!cfg.deviceId) { toast('Эхлээд төхөөрөмжөө сонгоно уу', 'err'); return; }
  if (!cfg.playerId) {
    toast('Эхлээд тоглогчоо сонгоно уу', 'err');
    E.player.focus();
    return;
  }
  unlockAudio();
  E.start.disabled = true;
  setNotice('Хайрцаг руу илгээж байна…');
  try {
    const r = await api.post('/game/prepare', cfg);
    state.prepared = r;
    renderSeq(r.steps.map((btns, i) => ({ i, buttons: btns })));
    await api.post('/game/start', { deviceId: cfg.deviceId, sessionId: r.sessionId });
    E.stop.disabled = false;
  } catch (e) {
    toast(e.message, 'err');
    setNotice(e.message, 'err');
    syncDeviceUi();
  }
}

async function doStop() {
  try { await api.post('/game/stop', { deviceId: state.deviceId }); }
  catch (e) { toast(e.message, 'err'); }
}

// ============================================================ ЯВЦ
function resetLive(s) {
  if (live?.timer) clearInterval(live.timer);
  live = {
    total: s.total, done: 0, t0: null,
    armedAt: Date.now(), countdownMs: s.countdownMs ?? 0, timer: null,
    cueMode: s.cueMode,
  };
  E.board.classList.remove('is-done');
  E.liveBody.innerHTML = '';
  E.stProgress.textContent = `0 / ${s.total}`;
  E.stAvg.textContent = '–';
  E.stAvgLabel.textContent = 'Дундаж хугацаа';
  E.stBest.textContent = '–';
  E.stWrong.textContent = '–';
  E.stElapsed.textContent = '–';
  $$('.big').forEach((b) => b.classList.add('is-idle'));
  renderBeads(s.total);
  lampsOff();
  hintLimb();
  E.liveChart.innerHTML =
    '<div class="empty">Хугацаа үе дуусмагц бүтнээр ирнэ — хайрцаг өөрөө хэмжиж байна.</div>';

  live.timer = setInterval(() => {
    if (!live) return;
    if (live.t0 === null) {
      const left = live.countdownMs - (Date.now() - live.armedAt);
      E.stElapsed.textContent = left > 0 ? `${Math.ceil(left / 1000)}…` : '–';
      return;
    }
    E.stElapsed.textContent = fmtSec(Date.now() - live.t0);
  }, 100);
}

function endLive() {
  if (live?.timer) clearInterval(live.timer);
  live = null;
}

// ============================================================ ҮР ДҮН
/** Үе дуусмагц бүтэн тайланг татаж график, хүснэгтийг нэг дор зурна. */
async function showResult(r) {
  endLive();
  state.activeSession = null;
  E.board.classList.add('is-done');
  lampsOff();
  hintLimb();
  $$('.big').forEach((b) => b.classList.remove('is-idle'));

  const who = r.playerName || 'Тодорхойгүй тоглогч';
  const aborted = r.status !== 'completed';

  E.stProgress.textContent = `${r.stepsDone} / ${r.stepsPlanned}`;
  E.stAvg.textContent = fmtS(r.avgRt);
  E.stAvgLabel.textContent = 'Энэ удаагийн дундаж';
  E.stBest.textContent = fmtS(r.bestRt);
  E.stWrong.textContent = String(r.wrong ?? 0);
  E.stElapsed.textContent = fmtSec(r.totalMs);
  E.boardState.innerHTML = aborted
    ? `<b>${esc(who)}</b> — тасалдлаа`
    : `<b>${esc(who)}</b> — сайн байна!`;

  const srcNote = r.source === 'offline' ? ' Офлайн тоглосон тайлан.' : '';
  const assignNote = r.unassigned
    ? ' <b>Хэний тоглолт болох нь тодорхойгүй</b> — «Түүх» хэсгээс оноож өгнө үү.'
    : '';
  setNotice(
    `${esc(who)} ${aborted ? 'тасалсан' : 'дуусгалаа'}. ` +
    `${r.hits}/${r.stepsDone} зөв, дундаж ${fmtS(r.avgRt)}, ` +
    `хамгийн хурдан ${fmtS(r.bestRt)}, алдаа ${r.wrong ?? 0}.${srcNote}${assignNote}`,
    aborted ? 'warn' : 'ok');

  toast(aborted ? 'Тасалдлаа' : 'Дууслаа!', aborted ? 'warn' : 'ok');

  // Бүтэн дэлгэрэнгүйг татаж хүснэгт, график зурна
  try {
    const d = await api.get(`/sessions/${r.sessionId}`);
    markBeadsFinal(d.steps);
    renderResultTable(d.steps, d.presses);
    renderResultChart(d.steps);
  } catch (e) {
    E.liveChart.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
  bus.emit('data_changed', {});
}

function renderResultChart(steps) {
  const pts = steps.filter((s) => s.reaction_ms != null)
    .map((s, i) => ({ y: s.reaction_ms, label: `${i + 1}-р алхам` }));
  if (!pts.length) {
    E.liveChart.innerHTML = '<div class="empty">Хэмжилт байхгүй</div>';
    return;
  }
  lineChart(E.liveChart, {
    series: [{ name: 'Хугацаа', color: '#7E9442', points: pts }],
    showTrend: pts.length > 3,
  });
}

function renderResultTable(steps, presses) {
  // Алхам бүрийн буруу даралтуудыг хамтад харуулна
  const wrongBy = new Map();
  for (const p of presses) {
    if (p.is_target) continue;
    if (!wrongBy.has(p.step_idx)) wrongBy.set(p.step_idx, []);
    wrongBy.get(p.step_idx).push(p.button);
  }
  E.liveBody.innerHTML = steps.map((s) => {
    const targets = s.targets ? s.targets.split(',').map(Number) : [];
    const wrong = wrongBy.get(s.step_idx) || [];
    const hold = presses.filter((p) => p.step_idx === s.step_idx && p.is_target && p.hold_ms)
      .map((p) => p.hold_ms);
    const avgHold = hold.length ? hold.reduce((a, b) => a + b, 0) / hold.length : null;
    return `<tr>
      <td>${s.step_idx + 1}</td>
      <td>${padChips(targets)}</td>
      <td class="${s.result === 'hit' ? 'good' : 'bad'}">${s.result === 'hit' ? 'Зөв' : 'Алдсан'}</td>
      <td><b>${fmtS(s.reaction_ms)}</b></td>
      <td>${fmtS(avgHold)}</td>
      <td>${wrong.length ? padChips(wrong) : '–'}</td>
    </tr>`;
  }).join('');
}

// ============================================================ ЭВЕНТ
function wireBus() {
  bus.on('devices', (d) => { state.devices = d.devices || []; renderDevices(); });

  bus.on('device_status', (d) => {
    const i = state.devices.findIndex((x) => x.deviceId === d.deviceId);
    if (i > -1) state.devices[i] = { ...state.devices[i], ...d };
    else state.devices.push(d);
    if (d.deviceId === state.deviceId) {
      // Үр дүнгийн мэдээллийг дарахгүй
      if (!E.board.classList.contains('is-done') || !d.online) syncDeviceUi();
      else { E.devDot.className = `dot ${d.online ? 'on' : ''}`; }
    }
    renderDeviceOptions();
  });

  bus.on('session_started', (s) => {
    if (s.deviceId !== state.deviceId) return;
    state.activeSession = s;
    resetLive(s);
    E.start.disabled = true;
    E.stop.disabled = false;
    const cue = s.cueMode === 'sound' ? 'дуугаар' : 'гэрлээр';
    setNotice(`<b>${esc(s.playerName)}</b> тоглож байна — ${esc(limbLabel(s.limb))}, ${cue} дохиолно. ` +
              'Хугацаа үе дуусмагц бүтнээр ирнэ.', 'warn');
    E.boardState.innerHTML = `<b>${esc(s.playerName)}</b> — бэлдээрэй!`;
    toast('Эхэллээ!', 'ok');
  });

  // Явцын дохио — ЦАГГҮЙ, зөвхөн "хэд дэх алхам асав"
  bus.on('prog', (m) => {
    if (m.deviceId !== state.deviceId) return;
    lampsOff();
    const cls = m.cue === 'sound' ? 'sound' : 'on';
    for (const b of m.targets) lamp(b)?.classList.add(cls);
    renderLampAttrs();
    hintLimb();

    if (live) {
      if (live.t0 === null) {
        live.t0 = Date.now();
        $$('.big').forEach((b) => b.classList.remove('is-idle'));
        const s = state.activeSession;
        E.boardState.innerHTML = s ? `<b>${esc(s.playerName)}</b> тоглож байна` : 'Тоглож байна';
      }
      live.done = m.i;
      E.stProgress.textContent = `${m.i + 1} / ${m.n || live.total}`;
      markBeadProgress(m.i, m.n || live.total);
    }
    if (m.cue === 'sound') playTargets(m.targets);
  });

  bus.on('session_finished', (r) => {
    if (r.deviceId !== state.deviceId) {
      toast(`Өөр төхөөрөмжөөс тайлан ирлээ (${r.playerName || 'тодорхойгүй'})`, 'ok');
      bus.emit('data_changed', {});
      return;
    }
    showResult(r);
  });

  bus.on('device_error', (m) => toast(`Хайрцаг: ${m.msg}`, 'err'));
  bus.on('test_ok', () => toast('Реле шалгалт дууслаа', 'ok'));
  bus.on('players', () => loadPlayersIntoSelect().catch(() => {}));
}

function renderDeviceOptions() {
  // Зөвхөн сонголтын текстийг шинэчилнэ (сонголтыг хөндөхгүй)
  for (const o of E.devSel.options) {
    const d = state.devices.find((x) => x.deviceId === o.value);
    if (d) o.textContent = `${d.name || d.deviceId}${d.online ? '' : '  (холбогдоогүй)'}`;
  }
}

async function loadPlayersIntoSelect() {
  const r = await api.get('/players');
  state.players = r.players;
  fillSelect(E.player, r.players.filter((p) => p.active), {
    placeholder: '— тоглогчоо сонго —',
  });
}

// ============================================================ ЭХЛЭЛ
export async function initGame() {
  cacheEls();
  renderLamps();

  const meta = await api.get('/levels');
  state.levels = meta.levels;
  state.limbs = meta.limbs;
  state.modes = meta.modes;
  state.patterns = meta.patterns;

  fillSelect(E.mode, Object.entries(meta.modes).map(([id, m]) => ({ id, name: m.label })));
  fillSelect(E.pattern, Object.entries(meta.patterns).map(([id, name]) => ({ id, name })));

  selectedLimb = localStorage.getItem('rt_limb') || 'hand';
  if (!state.limbs.some((l) => l.id === selectedLimb)) selectedLimb = 'hand';
  renderLimbSeg();
  applyLevel(1);
  hintLimb();

  const devs = await api.get('/devices');
  state.devices = devs.devices;
  const saved = localStorage.getItem('rt_device');
  if (saved && state.devices.some((d) => d.deviceId === saved)) state.deviceId = saved;
  renderDevices();

  await loadPlayersIntoSelect();
  initAudio();

  // --- эвентүүд ---
  E.devSel.addEventListener('change', () => {
    state.deviceId = E.devSel.value || null;
    localStorage.setItem('rt_device', state.deviceId || '');
    E.board.classList.remove('is-done');
    syncDeviceUi();
  });
  E.start.addEventListener('click', doStart);
  E.stop.addEventListener('click', doStop);
  E.preview.addEventListener('click', doPreview);
  E.test?.addEventListener('click', doTest);
  E.mode.addEventListener('change', syncVisibility);
  E.pattern.addEventListener('change', syncVisibility);
  E.mix.addEventListener('input', syncVisibility);
  E.audio.addEventListener('change', syncCue);

  syncVisibility();
  wireBus();
}

export { loadPlayersIntoSelect };
