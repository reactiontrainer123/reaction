// ===========================================================================
//  Суралцагчийн хуудас — өөрийн ахиц, тоглолтууд
//
//  Суралцагч багшийн өгсөн кодоор нэвтэрнэ. Зөвхөн өөрийн дүнг хардаг:
//  сервер талд /api/stats/me, /api/sessions нь player_id-гаар хязгаарлана.
// ===========================================================================
import {
  $, $$, api, state, toast, requireUser, logout,
  fmtS, fmtSec, fmtPct, fmtDate, esc, btnLabel, padChip, padChips,
  levelLabel, LIMB_SHORT, limbLabel, padColorIndex,
} from './core.js';
import { lineChart, barChart } from './chart.js';

const PAD_COLORS = ['#E3A32A', '#C14A30', '#7E9442', '#3B6E72'];
const padColor = (i) => PAD_COLORS[i % 4];
const empty = (cols, text) => `<tr><td colspan="${cols}" class="muted">${text}</td></tr>`;

let currentTab = 'me';

function showTab(name) {
  currentTab = name;
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  $$('.tabpanel').forEach((p) => p.classList.toggle('active', p.id === `tab-${name}`));
  (name === 'games' ? loadGames : loadMe)().catch((e) => toast(e.message, 'err'));
}

// ================================================================ АХИЦ ====
async function loadMe() {
  const level = $('#sLevel').value;
  const limb = $('#sLimb').value;
  const r = await api.get(`/stats/me?level=${level}&limb=${limb}`);

  if (!r.player) {
    $('#sProgress').innerHTML =
      '<div class="notice warn">Таны нэр дээр тоглолт бүртгэгдээгүй байна. ' +
      'Багшаасаа асууна уу.</div>';
    $('#sChart').innerHTML = '<div class="empty">Дүн алга</div>';
    $('#sBtnChart').innerHTML = '<div class="empty">Дүн алга</div>';
    $('#sLevelBody').innerHTML = '';
    return;
  }
  $('#meSub').textContent = r.player.team ? `${r.player.team}` : 'Ой тогтоолтын дасгал';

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
    <td class="num">${l.n}</td><td class="num">${fmtS(l.avg_rt)}</td>
    <td class="num">${fmtS(l.best_rt)}</td><td class="num">${fmtPct(l.accuracy)}</td></tr>`)
    .join('') || empty(6, 'Дүн алга.');
}

// ========================================================== ТОГЛОЛТУУД ====
async function loadGames() {
  const r = await api.get('/sessions?limit=200');
  $('#gamesBody').innerHTML = r.sessions.map((s) => `
    <tr>
      <td>${fmtDate(s.started_at || s.created_at)}
        ${s.source === 'offline' ? '<br><span class="tag tag-warn">офлайн</span>' : ''}</td>
      <td>${esc(levelLabel(s.level))}</td>
      <td>${esc(LIMB_SHORT[s.limb] || s.limb)}</td>
      <td class="num">${s.hits}/${s.steps_planned}</td>
      <td class="num"><b>${fmtS(s.avg_rt_ms)}</b></td>
      <td class="num">${fmtS(s.best_rt_ms)}</td>
      <td class="num">${s.wrong_presses}</td>
      <td><span class="link" data-open="${s.id}">үзэх</span></td>
    </tr>`).join('') || empty(8, 'Тоглолт байхгүй байна.');

  $$('#gamesBody [data-open]').forEach((el) =>
    el.addEventListener('click', () => openSession(el.dataset.open).catch((e) => toast(e.message, 'err'))));
}

async function openSession(id) {
  const r = await api.get(`/sessions/${id}`);
  const s = r.session;
  $('#sessionDetail').hidden = false;
  $('#sdTitle').textContent =
    `${levelLabel(s.level)} дасгал, ${limbLabel(s.limb)}. ${fmtDate(s.started_at || s.created_at)}`;

  $('#sdSummary').innerHTML = `
    <div class="stat"><span>${s.hits}/${s.steps_planned}</span><em>Зөв дарсан</em></div>
    <div class="stat good"><span>${fmtS(s.avg_rt_ms)}</span><em>Дундаж</em></div>
    <div class="stat good"><span>${fmtS(s.best_rt_ms)}</span><em>Хамгийн хурдан</em></div>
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

// ================================================================ ЭХЛЭЛ ====
async function main() {
  const user = await requireUser('student');
  if (!user) return;
  $('#meName').textContent = user.name || user.login;
  $('#btnLogout').addEventListener('click', logout);

  $$('[data-tab]').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
  $('#sLevel').addEventListener('change', () => loadMe().catch(() => {}));
  $('#sLimb').addEventListener('change', () => loadMe().catch(() => {}));
  $('#sdClose').addEventListener('click', () => { $('#sessionDetail').hidden = true; });

  try { await loadMe(); } catch (e) { toast(e.message, 'err'); }

  window.addEventListener('resize', () => {
    if (currentTab === 'me') loadMe().catch(() => {});
  });
}

main();
