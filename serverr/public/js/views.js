// ===========================================================================
//  Төхөөрөмж · Суралцагчид · Түүх · Ахиц · Бүртгэл
//  Хугацааг хаа сайгүй СЕКУНДЭЭР харуулна (миллисекунд зөвхөн CSV-д).
// ===========================================================================
import {
  $, $$, api, bus, state, toast, fillSelect,
  fmtS, fmtSec, fmtPct, fmtDate, esc, btnLabel, padChip, padChips,
  levelLabel, limbLabel, LIMB_SHORT, SOURCE_LABEL, padColorIndex,
} from './core.js';
import { lineChart, barChart } from './chart.js';

const PAD_COLORS = ['#E3A32A', '#C14A30', '#7E9442', '#3B6E72'];
const padColor = (i) => PAD_COLORS[(i % 4)];
const empty = (cols, text) => `<tr><td colspan="${cols}" class="muted">${text}</td></tr>`;
const relTime = (s) => {
  if (!s) return '–';
  const d = Date.now() - new Date(String(s).replace(' ', 'T')).getTime();
  if (!isFinite(d)) return fmtDate(s);
  if (d < 60e3) return 'дөнгөж сая';
  if (d < 3600e3) return `${Math.floor(d / 60e3)} минутын өмнө`;
  if (d < 86400e3) return `${Math.floor(d / 3600e3)} цагийн өмнө`;
  return fmtDate(s);
};

// ========================================================== ТӨХӨӨРӨМЖ ====
export async function loadDevices() {
  const r = await api.get('/devices');
  state.devices = r.devices;
  bus.emit('devices', { devices: r.devices });
  renderDevices();
}

function renderDevices() {
  $('#devicesBody').innerHTML = state.devices.map((d) => {
    const running = d.state === 'running' || d.state === 'countdown';
    const tag = !d.online
      ? '<span class="tag tag-warn">холбогдоогүй</span>'
      : running ? '<span class="tag">тоглож байна</span>'
                : '<span class="tag tag-ok">бэлэн</span>';
    return `<tr>
      <td><b>${esc(d.name || d.deviceId)}</b></td>
      <td><code>${esc(d.deviceId)}</code></td>
      <td>${tag}</td>
      <td class="num">${d.rssi ? `${d.rssi} dBm` : '–'}</td>
      <td class="num">${d.queued || 0}</td>
      <td>${esc(d.fw || '–')}</td>
      <td>${esc(relTime(d.lastSeen))}</td>
      <td>
        <span class="link" data-dev-rename="${esc(d.deviceId)}">нэр солих</span>
        &nbsp; <span class="link-danger" data-dev-del="${esc(d.deviceId)}">бүртгэлээс устгах</span>
      </td>
    </tr>`;
  }).join('') || empty(8, 'Хайрцаг холбоогүй байна. Дээрээс ID, Key-гээ оруулж холбоно уу.');

  $$('#devicesBody [data-dev-rename]').forEach((el) => el.addEventListener('click', async () => {
    const id = el.dataset.devRename;
    const cur = state.devices.find((d) => d.deviceId === id);
    const name = prompt('Хайрцгийн шинэ нэр:', cur?.name || id);
    if (name === null) return;
    try {
      await api.patch(`/devices/${id}`, { name: name.trim() });
      await loadDevices();
      toast('Нэр солигдлоо', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  }));

  $$('#devicesBody [data-dev-del]').forEach((el) => el.addEventListener('click', async () => {
    const id = el.dataset.devDel;
    if (!confirm(
      `«${id}»-г бүртгэлээсээ устгах уу?\n\n` +
      'Таны хуучин тоглолтын түүх хэвээр хадгалагдана, гэхдээ энэ хайрцгийг ' +
      'дахин ашиглахын тулд ID, Key-гээр дахин холбох шаардлагатай. ' +
      'Устгасны дараа өөр хүн холбож болно.')) return;
    try {
      await api.del(`/devices/${id}`);
      if (state.deviceId === id) state.deviceId = null;
      await loadDevices();
      toast('Бүртгэлээс устгалаа', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  }));
}

export function initDevices() {
  const msg = (text, kind = 'err') => {
    const el = $('#dvMsg');
    el.className = `notice ${kind}`;
    el.innerHTML = text;
    el.hidden = false;
  };

  $('#btnClaim').addEventListener('click', async () => {
    const deviceId = $('#dvId').value.trim().toUpperCase();
    const key = $('#dvKey').value.trim();
    const name = $('#dvName').value.trim();
    if (!deviceId || !key) { msg('ID болон Key хоёуланг бичнэ үү.'); return; }
    try {
      const r = await api.post('/devices/claim', { deviceId, key, name });
      $('#dvId').value = $('#dvKey').value = $('#dvName').value = '';
      msg(`<b>${esc(r.device.name)}</b> холбогдлоо. Одоо «Тоглох» хэсгээс ашиглаж болно.`, 'ok');
      state.deviceId = r.device.deviceId;
      await loadDevices();
      toast('Хайрцаг холбогдлоо', 'ok');
    } catch (e) { msg(esc(e.message)); }
  });

  bus.on('device_status', () => { if (state.devices.length) renderDevices(); });
}

// ========================================================== СУРАЛЦАГЧИД ====
export async function loadPlayers() {
  const r = await api.get('/players');
  state.players = r.players;
  bus.emit('players', r.players);
  renderPlayers();
  fillSelect($('#hPlayer'), state.players, { placeholder: 'Бүгд' });
  fillSelect($('#sPlayer'), state.players, { placeholder: 'Суралцагч сонгох' });
  const sel = $('#sdPlayerSel');
  if (sel) fillSelect(sel, state.players.filter((p) => p.active), { placeholder: '— сонгох —' });
}

function codeCell(p) {
  if (!p.login_code) {
    return `<span class="muted">байхгүй</span> ` +
           `<span class="link" data-act="code" data-id="${p.id}">үүсгэх</span>`;
  }
  return `<span class="code">${esc(p.login_code)}` +
         `<button type="button" data-copy="${esc(p.login_code)}">хуулах</button></span>` +
         `<br><span class="link" data-act="code" data-id="${p.id}">шинэ код</span>`;
}

function renderPlayers() {
  $('#playersBody').innerHTML = state.players.map((p) => `
    <tr>
      <td><b>${esc(p.name)}</b>${p.active ? '' : ' <span class="tag tag-warn">идэвхгүй</span>'}
        ${p.note ? `<br><span class="muted">${esc(p.note)}</span>` : ''}</td>
      <td>${esc(p.team || '–')}</td>
      <td>${codeCell(p)}</td>
      <td class="num">${p.games || 0}</td>
      <td class="num">${fmtS(p.avg_rt)}</td>
      <td>
        <span class="link" data-act="toggle" data-id="${p.id}">${p.active ? 'нуух' : 'сэргээх'}</span>
        &nbsp; <span class="link-danger" data-act="del" data-id="${p.id}">устгах</span>
      </td>
    </tr>`).join('') || empty(6, 'Одоогоор суралцагч бүртгэгдээгүй. Дээрээс нэмнэ үү.');

  $$('#playersBody [data-copy]').forEach((el) => el.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(el.dataset.copy);
      toast('Код хуулагдлаа', 'ok');
    } catch { toast('Хуулж чадсангүй — гараар бичнэ үү', 'err'); }
  }));

  $$('#playersBody [data-act]').forEach((el) => el.addEventListener('click', async () => {
    const id = el.dataset.id;
    const p = state.players.find((x) => String(x.id) === id);
    try {
      if (el.dataset.act === 'del') {
        if (!confirm(`«${p.name}»-г устгах уу?\n\nТоглолтын түүх нь хэвээр үлдэнэ ` +
                     '(хэнд ч оноогоогүй болно), нэвтрэх код хүчингүй болно.')) return;
        await api.del(`/players/${id}`);
        toast('Устгалаа', 'ok');
      } else if (el.dataset.act === 'code') {
        if (p.login_code && !confirm(
          `«${p.name}»-д шинэ код үүсгэх үү?\n\nХуучин код ажиллахаа болино.`)) return;
        const r = await api.post(`/players/${id}/reset-code`, {});
        toast(`Шинэ код: ${r.loginCode}`, 'ok');
      } else {
        await api.patch(`/players/${id}`, { active: p.active ? 0 : 1 });
        toast('Шинэчиллээ', 'ok');
      }
      await loadPlayers();
    } catch (e) { toast(e.message, 'err'); }
  }));
}

export function initPlayers() {
  $('#btnAddPlayer').addEventListener('click', async () => {
    const name = $('#npName').value.trim();
    if (!name) { toast('Нэр бичнэ үү', 'err'); $('#npName').focus(); return; }
    try {
      const r = await api.post('/players', {
        name,
        team: $('#npTeam').value.trim(),
        note: $('#npNote').value.trim(),
        createLogin: $('#npLogin').checked,
      });
      $('#npName').value = $('#npTeam').value = $('#npNote').value = '';
      const el = $('#npMsg');
      if (r.loginCode) {
        el.className = 'notice ok';
        el.innerHTML = `<b>${esc(name)}</b> нэмэгдлээ. Нэвтрэх код: ` +
                       `<span class="code">${esc(r.loginCode)}</span> — хүүхдэд өгнө үү.`;
      } else {
        el.className = 'notice ok';
        el.innerHTML = `<b>${esc(name)}</b> нэмэгдлээ.`;
      }
      el.hidden = false;
      await loadPlayers();
      toast(`${name} нэмэгдлээ`, 'ok');
    } catch (e) { toast(e.message, 'err'); }
  });
}

// ================================================================ ТҮҮХ ====
let showUnassignedOnly = false;

export async function loadHistory() {
  const q = new URLSearchParams();
  if ($('#hPlayer').value) q.set('playerId', $('#hPlayer').value);
  if ($('#hLevel').value) q.set('level', $('#hLevel').value);
  if ($('#hLimb').value) q.set('limb', $('#hLimb').value);
  if (showUnassignedOnly) q.set('unassigned', '1');
  const r = await api.get(`/sessions?${q}`);

  // Эзэнгүй тайлангийн анхааруулга
  try {
    const ov = await api.get('/stats/overview');
    const n = ov.unassigned || 0;
    $('#unassignedBanner').hidden = n === 0 || showUnassignedOnly;
    $('#unCount').textContent = String(n);
  } catch { /* noop */ }

  $('#historyBody').innerHTML = r.sessions.map((s) => `
    <tr>
      <td>${fmtDate(s.started_at || s.created_at)}
        ${s.source === 'offline' ? '<br><span class="tag tag-warn">офлайн</span>' : ''}</td>
      <td>${s.player_name
        ? `<b>${esc(s.player_name)}</b>`
        : '<span class="muted">оноогоогүй</span>'}</td>
      <td>${esc(levelLabel(s.level))}${s.cue_mode === 'sound' ? ' <span class="tag tag-warn">дуу</span>' : ''}</td>
      <td>${esc(LIMB_SHORT[s.limb] || s.limb)}</td>
      <td class="num">${s.hits}/${s.steps_planned}</td>
      <td class="num"><b>${fmtS(s.avg_rt_ms)}</b></td>
      <td class="num">${fmtS(s.best_rt_ms)}</td>
      <td class="num">${s.wrong_presses}</td>
      <td><span class="tag ${s.status === 'completed' ? 'tag-ok' : 'tag-warn'}">${
        s.status === 'completed' ? 'дууссан' : 'тасарсан'}</span></td>
      <td><span class="link" data-open="${s.id}">үзэх</span>
        &nbsp; <span class="link-danger" data-del="${s.id}">устгах</span></td>
    </tr>`).join('') || empty(10, showUnassignedOnly
      ? 'Оноогоогүй тайлан байхгүй.' : 'Тоглолт бүртгэгдээгүй байна.');

  $$('#historyBody [data-open]').forEach((el) =>
    el.addEventListener('click', () => openSession(el.dataset.open)));
  $$('#historyBody [data-del]').forEach((el) =>
    el.addEventListener('click', async () => {
      if (!confirm('Энэ тоглолтыг устгах уу? Үүнийг буцаах боломжгүй.')) return;
      try {
        await api.del(`/sessions/${el.dataset.del}`);
        await loadHistory();
        toast('Устгалаа', 'ok');
      } catch (e) { toast(e.message, 'err'); }
    }));
}

/** Даралтуудаас товч тус бүрийн дундажийг бодно (серверээс дахин асуухгүй). */
function byButtonFrom(presses) {
  const acc = new Map();
  for (const p of presses) {
    if (!p.is_target || p.phase !== 'step' || p.reaction_ms == null) continue;
    if (!acc.has(p.button)) acc.set(p.button, []);
    acc.get(p.button).push(p.reaction_ms);
  }
  return [...acc.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([button, arr]) => ({
      button,
      n: arr.length,
      avg_rt: arr.reduce((x, y) => x + y, 0) / arr.length,
    }));
}

let openSessionId = null;

async function openSession(id) {
  const r = await api.get(`/sessions/${id}`);
  const s = r.session;
  openSessionId = s.id;
  $('#sessionDetail').hidden = false;
  $('#sdTitle').textContent =
    `${s.player_name || 'Оноогоогүй'}, ${levelLabel(s.level)} дасгал, ${limbLabel(s.limb)}. ` +
    `${fmtDate(s.started_at || s.created_at)}` +
    `${s.source === 'offline' ? '  ·  офлайн тоглосон' : ''}` +
    `${s.device_name ? `  ·  ${s.device_name}` : ''}`;
  $('#sdCsv').href = `/api/sessions/${s.id}/export.csv`;

  // Оноох хэсэг
  const assign = $('#sdAssign');
  if (assign) assign.hidden = !!s.player_id;

  $('#sdSummary').innerHTML = `
    <div class="stat"><span>${s.hits}/${s.steps_planned}</span><em>Зөв дарсан</em></div>
    <div class="stat good"><span>${fmtS(s.avg_rt_ms)}</span><em>Дундаж</em></div>
    <div class="stat good"><span>${fmtS(s.best_rt_ms)}</span><em>Хамгийн хурдан</em></div>
    <div class="stat"><span>${fmtS(s.worst_rt_ms)}</span><em>Хамгийн удаан</em></div>
    <div class="stat ${s.wrong_presses ? 'bad' : ''}"><span>${s.wrong_presses}</span><em>Алдаа</em></div>
    <div class="stat"><span>${fmtPct(s.accuracy)}</span><em>Нарийвчлал</em></div>
    <div class="stat"><span>${fmtSec(s.total_ms)}</span><em>Нийт хугацаа</em></div>`;

  const hits = r.steps.filter((x) => x.result === 'hit' && x.reaction_ms != null);
  lineChart($('#sdChart'), {
    series: [{
      name: 'Хугацаа', color: '#3B6E72',
      points: hits.map((x) => ({
        y: x.reaction_ms,
        label: `${x.step_idx + 1}-р алхам (${x.targets.split(',').map((b) => btnLabel(Number(b))).join('+')})`,
      })),
    }],
    showTrend: hits.length > 3,
  });

  barChart($('#sdBtnChart'), {
    items: byButtonFrom(r.presses).map((b) => ({
      label: btnLabel(b.button), value: b.avg_rt, color: padColor(b.button),
    })),
  });

  const stepMap = new Map(r.steps.map((x) => [x.step_idx, x]));
  $('#sdPresses').innerHTML = r.presses.map((p) => {
    const st = stepMap.get(p.step_idx);
    const targets = st && st.targets ? st.targets.split(',').map(Number) : [];
    return `<tr>
      <td class="num">${p.step_idx + 1}</td>
      <td>${padChips(targets)}</td>
      <td>${padChip(p.button)}</td>
      <td><span class="tag ${p.is_target ? 'tag-ok' : 'tag-bad'}">${
        p.is_target ? 'зөв' : (p.phase === 'gap' ? 'эрт дарсан' : 'буруу')}</span></td>
      <td class="num">${fmtS(p.reaction_ms)}</td>
      <td class="num">${fmtS(p.hold_ms)}</td>
    </tr>`;
  }).join('') || empty(6, 'Даралт бүртгэгдээгүй.');

  $('#sessionDetail').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export function initHistory() {
  $('#btnHRefresh').addEventListener('click', () => loadHistory().catch((e) => toast(e.message, 'err')));
  $('#hPlayer').addEventListener('change', () => loadHistory().catch(() => {}));
  $('#hLevel').addEventListener('change', () => loadHistory().catch(() => {}));
  $('#hLimb').addEventListener('change', () => loadHistory().catch(() => {}));
  $('#sdClose').addEventListener('click', () => { $('#sessionDetail').hidden = true; });

  $('#btnShowUnassigned').addEventListener('click', () => {
    showUnassignedOnly = true;
    $('#hPlayer').value = '';
    loadHistory().catch((e) => toast(e.message, 'err'));
  });

  $('#btnAssign').addEventListener('click', async () => {
    const pid = Number($('#sdPlayerSel').value);
    if (!pid) { toast('Суралцагчаа сонгоно уу', 'err'); return; }
    try {
      await api.patch(`/sessions/${openSessionId}`, { playerId: pid });
      toast('Оноогдлоо', 'ok');
      showUnassignedOnly = false;
      await loadHistory();
      await openSession(openSessionId);
    } catch (e) { toast(e.message, 'err'); }
  });
}

// ================================================================ АХИЦ ====
export async function loadStats() {
  const pid = $('#sPlayer').value;
  const level = $('#sLevel').value;
  const limb = $('#sLimb')?.value || 'all';

  if (pid) {
    const r = await api.get(`/stats/player/${pid}?level=${level}&limb=${limb}`);
    const pr = r.progress;
    const imp = pr.improvementPct;

    $('#sProgress').innerHTML = `
      <div class="stat"><span>${pr.count}</span><em>Тоглосон</em></div>
      <div class="stat"><span>${fmtS(pr.firstAvgRt)}</span><em>Эхний 3-ын дундаж</em></div>
      <div class="stat"><span>${fmtS(pr.lastAvgRt)}</span><em>Сүүлийн 3-ын дундаж</em></div>
      <div class="stat ${imp == null ? '' : imp > 0 ? 'good' : 'bad'}">
        <span>${imp == null ? '–' : `${imp > 0 ? '−' : '+'}${Math.abs(imp).toFixed(0)}%`}</span>
        <em>${imp == null ? 'Ахиц' : imp > 0 ? 'Хурдан болсон' : 'Удаан болсон'}</em></div>
      <div class="stat good"><span>${fmtS(pr.bestRt === Infinity ? null : pr.bestRt)}</span><em>Хамгийн хурдан</em></div>`;

    const ss = r.sessions.filter((x) => x.avg_rt_ms != null);
    lineChart($('#sChart'), {
      series: [
        { name: 'Дундаж', color: '#3B6E72', points: ss.map((x) => ({ y: x.avg_rt_ms, label: fmtDate(x.started_at) })) },
        { name: 'Хамгийн хурдан', color: '#7E9442', points: ss.map((x) => ({ y: x.best_rt_ms, label: fmtDate(x.started_at) })) },
      ],
      xLabels: ss.map((_, i) => i + 1),
      showTrend: true,
    });

    barChart($('#sBtnChart'), {
      items: r.byButton.map((b) => ({
        label: b.label || btnLabel(b.button), value: b.avg_rt, color: padColor(b.button),
      })),
    });

    $('#sLevelBody').innerHTML = r.byLevel.map((l) => `
      <tr><td>${esc(levelLabel(l.level))}</td><td>${esc(LIMB_SHORT[l.limb] || l.limb)}</td>
      <td class="num">${l.n}</td>
      <td class="num">${fmtS(l.avg_rt)}</td><td class="num">${fmtS(l.best_rt)}</td>
      <td class="num">${fmtPct(l.accuracy)}</td></tr>`).join('') || empty(6, 'Дүн алга.');
  } else {
    $('#sProgress').innerHTML = '<div class="notice">Дээрээс суралцагч сонгоно уу.</div>';
    $('#sChart').innerHTML = '<div class="empty">Суралцагч сонгогдоогүй байна</div>';
    $('#sBtnChart').innerHTML = '<div class="empty">Суралцагч сонгогдоогүй байна</div>';
    $('#sLevelBody').innerHTML = '';
  }

  const ov = await api.get('/stats/overview');
  $('#lbBody').innerHTML = ov.leaderboard.map((l) => `
    <tr><td><b>${esc(l.name)}</b></td><td>${esc(l.team || '–')}</td>
    <td>${esc(levelLabel(l.level))}</td><td>${esc(LIMB_SHORT[l.limb] || l.limb)}</td>
    <td class="num">${l.games}</td>
    <td class="num">${fmtS(l.avg_rt)}</td><td class="num">${fmtS(l.best_rt)}</td></tr>`).join('')
    || empty(7, 'Дүн алга.');
}

export function initStats() {
  $('#sPlayer').addEventListener('change', () => loadStats().catch((e) => toast(e.message, 'err')));
  $('#sLevel').addEventListener('change', () => loadStats().catch(() => {}));
  $('#sLimb')?.addEventListener('change', () => loadStats().catch(() => {}));
}

// =========================================================== БҮРТГЭЛ ====
export async function loadLogs() {
  const r = await api.get('/logs?limit=300');
  $('#logsBody').innerHTML = r.logs.map((l) => `
    <tr>
      <td>${esc(l.ts)}</td>
      <td>${esc(l.source === 'device' ? 'хайрцаг' : l.source === 'ui' ? 'хэрэглэгч' : 'сервер')}</td>
      <td><span class="tag ${l.level === 'error' ? 'tag-bad' : l.level === 'warn' ? 'tag-warn' : 'tag-ok'}">${
        esc(l.level === 'error' ? 'алдаа' : l.level === 'warn' ? 'анхаар' : 'мэдээ')}</span></td>
      <td style="white-space:normal">${esc(l.message)}</td>
    </tr>`).join('') || empty(4, 'Бүртгэл хоосон.');
}

export function initLogs() {
  $('#btnLogRefresh').addEventListener('click', () => loadLogs().catch((e) => toast(e.message, 'err')));
}
