// ===========================================================================
//  Хамааралгүй (dependency-free) SVG график
//    lineChart(container, {series, yLabel, xLabels, showTrend})
//    barChart(container, {items, yLabel})
// ===========================================================================
const NS = 'http://www.w3.org/2000/svg';

// Самбарын дөрвөн товчны өнгөтэй ижил гэр бүл
const COLORS = ['#3B6E72', '#7E9442', '#E3A32A', '#C14A30', '#8A6BA8', '#4E7FA3'];
const AXIS = '#8C7A66';
const GRID = '#E7D9C1';
const INK  = '#3A2C21';

function mk(tag, attrs = {}, text) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) e.setAttribute(k, v);
  }
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Хэмжилт нь миллисекундээр ирдэг ч хүнд СЕКУНДЭЭР харуулна */
function nice(v) {
  if (v === null || v === undefined || !isFinite(v)) return '–';
  return (v / 1000).toFixed(2);
}

function empty(container, msg = 'Одоогоор өгөгдөл алга') {
  container.innerHTML = `<div class="empty">${msg}</div>`;
}

function frame(container) {
  const w = container.clientWidth || 700;
  const h = container.clientHeight || 260;
  const W = 800;
  const H = Math.max(180, Math.round((W * h) / Math.max(w, 1)));
  const svg = mk('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none' });
  container.innerHTML = '';
  container.appendChild(svg);
  return { svg, W, H };
}

/** Хамгийн бага квадратын аргаар шугаман тренд */
function linreg(pts) {
  const n = pts.length;
  if (n < 2) return null;
  let sx = 0, sy = 0, sxy = 0, sxx = 0;
  pts.forEach((p, i) => { sx += i; sy += p; sxy += i * p; sxx += i * i; });
  const d = n * sxx - sx * sx;
  if (!d) return null;
  const slope = (n * sxy - sx * sy) / d;
  const intercept = (sy - slope * sx) / n;
  return { slope, intercept };
}

// ---------------------------------------------------------------- шугаман
export function lineChart(container, { series = [], yLabel = '', xLabels = null, showTrend = false, yUnit = 'секунд' } = {}) {
  const usable = series.filter((s) => s.points && s.points.length);
  if (!usable.length) return empty(container);

  const { svg, W, H } = frame(container);
  const M = { l: 56, r: 14, t: 16, b: 36 };
  const iw = W - M.l - M.r;
  const ih = H - M.t - M.b;

  const allY = usable.flatMap((s) => s.points.map((p) => p.y)).filter((v) => v != null && isFinite(v));
  if (!allY.length) return empty(container);
  let minY = Math.min(...allY);
  let maxY = Math.max(...allY);
  const pad = (maxY - minY) * 0.15 || Math.max(10, maxY * 0.1);
  minY = Math.max(0, minY - pad);
  maxY = maxY + pad;
  const maxLen = Math.max(...usable.map((s) => s.points.length));

  const X = (i) => M.l + (maxLen <= 1 ? iw / 2 : (i / (maxLen - 1)) * iw);
  const Y = (v) => M.t + ih - ((v - minY) / (maxY - minY || 1)) * ih;

  // сүлжээ + y тэнхлэг
  for (let i = 0; i <= 4; i++) {
    const v = minY + ((maxY - minY) * i) / 4;
    const y = Y(v);
    svg.appendChild(mk('line', { x1: M.l, y1: y, x2: W - M.r, y2: y, stroke: GRID, 'stroke-width': 1.5 }));
    svg.appendChild(mk('text', {
      x: M.l - 8, y: y + 4, fill: AXIS, 'font-size': 12, 'text-anchor': 'end', 'font-weight': 700,
    }, nice(v)));
  }
  if (yLabel) {
    svg.appendChild(mk('text', {
      x: 12, y: M.t + ih / 2, fill: AXIS, 'font-size': 12,
      transform: `rotate(-90 12 ${M.t + ih / 2})`, 'text-anchor': 'middle',
    }, yLabel));
  }

  // x шошго
  const step = Math.max(1, Math.ceil(maxLen / 12));
  for (let i = 0; i < maxLen; i += step) {
    const lbl = xLabels ? xLabels[i] : i + 1;
    if (lbl === undefined) continue;
    svg.appendChild(mk('text', {
      x: X(i), y: H - 12, fill: AXIS, 'font-size': 11, 'text-anchor': 'middle',
    }, String(lbl)));
  }

  usable.forEach((s, si) => {
    const color = s.color || COLORS[si % COLORS.length];
    const pts = s.points;

    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ');
    svg.appendChild(mk('path', { d, fill: 'none', stroke: color, 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));

    // тренд шугам
    if (showTrend && pts.length > 2) {
      const reg = linreg(pts.map((p) => p.y));
      if (reg) {
        const y0 = reg.intercept;
        const y1 = reg.intercept + reg.slope * (pts.length - 1);
        svg.appendChild(mk('line', {
          x1: X(0), y1: Y(y0), x2: X(pts.length - 1), y2: Y(y1),
          stroke: reg.slope < 0 ? '#5C7F38' : '#B3402B',
          'stroke-width': 1.6, 'stroke-dasharray': '6 4', opacity: .85,
        }));
      }
    }

    pts.forEach((p, i) => {
      const c = mk('circle', { cx: X(i), cy: Y(p.y), r: pts.length > 60 ? 2.4 : 4, fill: color });
      c.appendChild(mk('title', {}, `${p.label ?? `#${i + 1}`}: ${nice(p.y)} ${yUnit}`));
      svg.appendChild(c);
    });
  });

  // тайлбар
  if (usable.length > 1 || usable[0].name) {
    let x = M.l + 6;
    usable.forEach((s, si) => {
      const color = s.color || COLORS[si % COLORS.length];
      svg.appendChild(mk('rect', { x, y: 4, width: 10, height: 10, rx: 2, fill: color }));
      const t = mk('text', { x: x + 14, y: 14, fill: AXIS, 'font-size': 12, 'font-weight': 700 }, s.name || `#${si + 1}`);
      svg.appendChild(t);
      x += 24 + (s.name || '').length * 6.2;
    });
  }
}

// -------------------------------------------------------------- баганан
export function barChart(container, { items = [], yLabel = '', yUnit = 'секунд' } = {}) {
  const list = items.filter((i) => i.value != null && isFinite(i.value));
  if (!list.length) return empty(container);

  const { svg, W, H } = frame(container);
  const M = { l: 56, r: 14, t: 16, b: 34 };
  const iw = W - M.l - M.r;
  const ih = H - M.t - M.b;
  const maxV = Math.max(...list.map((i) => i.value)) * 1.15 || 1;
  const Y = (v) => M.t + ih - (v / maxV) * ih;

  for (let i = 0; i <= 4; i++) {
    const v = (maxV * i) / 4;
    const y = Y(v);
    svg.appendChild(mk('line', { x1: M.l, y1: y, x2: W - M.r, y2: y, stroke: GRID, 'stroke-width': 1.5 }));
    svg.appendChild(mk('text', {
      x: M.l - 8, y: y + 4, fill: AXIS, 'font-size': 12, 'text-anchor': 'end', 'font-weight': 700,
    }, nice(v)));
  }
  if (yLabel) {
    svg.appendChild(mk('text', {
      x: 12, y: M.t + ih / 2, fill: AXIS, 'font-size': 12,
      transform: `rotate(-90 12 ${M.t + ih / 2})`, 'text-anchor': 'middle',
    }, yLabel));
  }

  const slot = iw / list.length;
  const bw = Math.min(70, slot * 0.62);
  list.forEach((it, i) => {
    const x = M.l + slot * i + (slot - bw) / 2;
    const y = Y(it.value);
    const r = mk('rect', {
      x, y, width: bw, height: Math.max(1, M.t + ih - y), rx: 7,
      fill: it.color || COLORS[i % COLORS.length],
    });
    r.appendChild(mk('title', {}, `${it.label}: ${nice(it.value)} ${yUnit}`));
    svg.appendChild(r);
    svg.appendChild(mk('text', {
      x: x + bw / 2, y: y - 8, fill: INK, 'font-size': 13, 'font-weight': 700,
      'text-anchor': 'middle',
    }, nice(it.value)));
    svg.appendChild(mk('text', {
      x: x + bw / 2, y: H - 12, fill: AXIS, 'font-size': 12, 'font-weight': 700, 'text-anchor': 'middle',
    }, it.label));
  });
}

export { COLORS };
