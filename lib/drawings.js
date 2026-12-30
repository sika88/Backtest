// Drawing tools: extra KLineChart overlays on top of the built-in ones.
import { registerOverlay } from 'klinecharts';

const BLUE = '#2962ff';
// the replay screen sets this: (entry, stop, target) -> order plan
export const projection = { plan: null, balance: 0, price: 0, contract: 1, bars: () => [] };
const text = (x, y, value, color = '#fff', bg = 'transparent', align = 'left', size = 11) => ({
  type: 'text', ignoreEvent: true, attrs: { x, y, text: value, align, baseline: 'middle' },
  styles: { color, size, backgroundColor: bg, borderColor: bg, paddingLeft: 3, paddingRight: 3, paddingTop: 2, paddingBottom: 2 },
});
const rect = (a, b, color, border) => ({
  type: 'rect', attrs: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) },
  styles: { style: 'stroke_fill', color, borderColor: border, borderSize: 1 },
});
const path = (coordinates, size = 1) => ({ type: 'line', attrs: { coordinates }, styles: { color: BLUE, size } });
const base = { needDefaultPointFigure: true, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false };

let done = false;
export function registerDrawings() {
  if (done) return;
  done = true;
  const add = (o) => registerOverlay({ ...base, ...o });

  add({ name: 'rectangle', totalStep: 3, createPointFigures: ({ coordinates: c }) => (c.length > 1 ? [rect(c[0], c[1], 'rgba(41,98,255,.15)', BLUE)] : []) });

  const pattern = (name, labels) => add({
    name, totalStep: labels.length + 1,
    createPointFigures: ({ coordinates: c }) => [
      ...(c.length > 1 ? [path(c)] : []),
      ...c.map((p, i) => text(p.x, p.y - 12, labels[i], '#fff', BLUE, 'center')),
    ],
  });
  pattern('xabcd', ['X', 'A', 'B', 'C', 'D']);
  pattern('abcd', ['A', 'B', 'C', 'D']);

  // Long / short, TradingView style. points: 0 entry, 1 stop, 2 target, 3 right edge
  add({
    name: 'position', totalStep: 2,
    performEventPressedMove: ({ points, performPointIndex, performPoint }) => {
      const e = points[0];
      if (performPointIndex === 0) for (const i of [1, 2]) Object.assign(points[i], { timestamp: e.timestamp, dataIndex: e.dataIndex });
      else if (performPointIndex === 3) Object.assign(performPoint, { value: e.value });
      else Object.assign(performPoint, { timestamp: e.timestamp, dataIndex: e.dataIndex });
    },
    createPointFigures: ({ coordinates: c, overlay, precision }) => {
      if (c.length < 3) return [];
      const [e, sl, tp] = overlay.points, x1 = c[0].x, x2 = Math.max(x1 + 60, c[3]?.x ?? x1 + 180), mid = (x1 + x2) / 2;
      const long = sl.value < e.value, f = (v) => v.toFixed(precision.price);
      const plan = projection.plan?.({ entry: e.value, stop: sl.value, target: tp.value });
      const ok = plan && !plan.error, tick = 10 ** -precision.price;
      const line = (name, v, amount) => `${name}: ${f(v)}  |  ${f(Math.abs(v - e.value))} (${(Math.abs(v - e.value) / e.value * 100).toFixed(3)}%) ${Math.round(Math.abs(v - e.value) / tick)}${ok ? `, Amount: ${amount.toFixed(2)}` : ''}`;
      const rr = Math.abs(tp.value - e.value) / Math.abs(e.value - sl.value || 1);
      const away = (y) => (y > c[0].y ? 12 : -12); // labels sit outside the box
      const placed = overlay.extendData?.placed === `${e.value},${sl.value},${tp.value}`;
      const open = ok && plan.type === 'market'; // limit and stop orders have no P&L until they fill
      const pnl = open ? (projection.price - e.value) * (long ? 1 : -1) * plan.lots * projection.contract : 0;
      const down = long ? 1 : -1;
      return [
        rect({ x: x1, y: c[0].y }, { x: x2, y: c[1].y }, 'rgba(242,54,69,.2)', 'rgba(242,54,69,.5)'),
        rect({ x: x1, y: c[0].y }, { x: x2, y: c[2].y }, 'rgba(8,153,129,.2)', 'rgba(8,153,129,.5)'),
        { type: 'line', attrs: { coordinates: [{ x: x1, y: c[0].y }, { x: x2, y: c[0].y }] }, styles: { color: '#787b86' } },
        text(mid, c[1].y + away(c[1].y), line('Stop', sl.value, ok ? projection.balance - plan.loss : 0), '#fff', '#f23645', 'center'),
        text(mid, c[2].y + away(c[2].y), line('Target', tp.value, ok ? projection.balance + plan.gain : 0), '#fff', '#089981', 'center'),
        text(mid, c[0].y + down * 12, ok ? `${open ? `Open PnL: ${pnl.toFixed(2)}` : 'Not filled'}, Qty: ${plan.lots} lots` : plan?.error || '', '#fff', pnl < 0 ? '#c62828' : '#00796b', 'center'),
        text(mid, c[0].y + down * 29, `Risk/reward ratio: ${rr.toFixed(2)}`, '#fff', pnl < 0 ? '#c62828' : '#00796b', 'center'),
        ...(ok ? [{ ...text(x2 + 8, c[0].y, placed ? 'Placed ✓' : `Place ${plan.type === 'market' ? 'market' : plan.type} order`, '#fff', placed ? '#555b6e' : '#2962ff', 'left', 13), key: 'place', ignoreEvent: false }] : []),
      ];
    },
  });

  // where you expect price to go
  add({
    name: 'forecast', totalStep: 3,
    createPointFigures: ({ coordinates: c, overlay, precision, xAxis }) => {
      if (c.length < 2) return [];
      const [a, b] = overlay.points, d = b.value - a.value, bars = Math.round(xAxis.convertFromPixel(c[1].x) - xAxis.convertFromPixel(c[0].x));
      const q = { x: (c[0].x + c[1].x) / 2, y: c[0].y };
      const curve = Array.from({ length: 21 }, (_, i) => { const t = i / 20, u = 1 - t; return { x: u * u * c[0].x + 2 * u * t * q.x + t * t * c[1].x, y: u * u * c[0].y + 2 * u * t * q.y + t * t * c[1].y }; });
      return [path(curve, 2), text(c[0].x, c[0].y + 14, a.value.toFixed(precision.price), '#fff', BLUE, 'center'),
        text(c[1].x, c[1].y - 14, `${b.value.toFixed(precision.price)}  ${d >= 0 ? '+' : ''}${(d / a.value * 100).toFixed(2)}% in ${bars} bars`, '#fff', d >= 0 ? '#089981' : '#f23645', 'center')];
    },
  });

  // candles between two points; returns [first index, last index]
  const span = (xAxis, x1, x2) => {
    const n = projection.bars().length - 1, at = (x) => Math.max(0, Math.min(n, Math.round(xAxis.convertFromPixel(x))));
    return [at(Math.min(x1, x2)), at(Math.max(x1, x2))];
  };

  // copy of a price move that you can drag elsewhere to compare
  add({
    name: 'barsPattern', totalStep: 3,
    createPointFigures: ({ coordinates: c, overlay, barSpace, yAxis }) => {
      const saved = overlay.extendData?.bars;
      if (!saved) return c.length > 1 ? [rect(c[0], c[1], 'rgba(41,98,255,.12)', BLUE)] : [];
      const v = overlay.points[0].value;
      return saved.flatMap(([o, h, l, cl], i) => {
        const x = c[0].x + i * barSpace.bar, y = (d) => yAxis.convertToPixel(v + d);
        return [
          { type: 'line', attrs: { coordinates: [{ x, y: y(h) }, { x, y: y(l) }] }, styles: { color: BLUE } },
          rect({ x: x - barSpace.halfGapBar, y: y(o) }, { x: x + barSpace.halfGapBar, y: y(cl) }, 'rgba(41,98,255,.6)', BLUE),
        ];
      });
    },
  });

  const vwap = (c, xAxis, yAxis) => {
    const data = projection.bars(), [from] = span(xAxis, c[0].x, c[0].x), points = [];
    const flat = !data.slice(from).some((b) => b.volume > 0);
    let pv = 0, vol = 0;
    for (let i = from; i < data.length; i++) {
      const b = data[i], w = flat ? 1 : b.volume || 0;
      pv += (b.high + b.low + b.close) / 3 * w; vol += w;
      if (vol) points.push({ x: xAxis.convertToPixel(i), y: yAxis.convertToPixel(pv / vol) });
    }
    return { points, flat };
  };
  add({
    name: 'vwap', totalStep: 2,
    createPointFigures: ({ coordinates: c, xAxis, yAxis }) => {
      if (!c.length) return [];
      const { points, flat } = vwap(c, xAxis, yAxis);
      if (points.length < 2) return [];
      const end = points[points.length - 1];
      return [path(points, 2), text(end.x + 6, end.y, flat ? 'VWAP (no volume in data)' : 'VWAP', BLUE)];
    },
  });

  // volume traded at each price between two candles, longest row = point of control
  const profile = (from, to, x, width, yAxis) => {
    const data = projection.bars().slice(from, to + 1), ROWS = 24;
    if (!data.length) return [];
    const lo = Math.min(...data.map((b) => b.low)), hi = Math.max(...data.map((b) => b.high)), size = (hi - lo) / ROWS || 1;
    const rows = new Array(ROWS).fill(0), flat = !data.some((b) => b.volume > 0);
    for (const b of data) {
      const a = Math.min(ROWS - 1, Math.floor((b.low - lo) / size)), z = Math.min(ROWS - 1, Math.floor((b.high - lo) / size));
      for (let r = a; r <= z; r++) rows[r] += (flat ? 1 : b.volume) / (z - a + 1);
    }
    const max = Math.max(...rows) || 1;
    return rows.map((v, r) => rect({ x, y: yAxis.convertToPixel(lo + r * size) }, { x: x + v / max * width, y: yAxis.convertToPixel(lo + (r + 1) * size) },
      v === max ? 'rgba(255,193,7,.55)' : 'rgba(41,98,255,.3)', 'rgba(15,17,23,.8)'));
  };
  add({
    name: 'fixedProfile', totalStep: 3,
    createPointFigures: ({ coordinates: c, xAxis, yAxis }) => {
      if (c.length < 2) return [];
      const [from, to] = span(xAxis, c[0].x, c[1].x), x = xAxis.convertToPixel(from), w = Math.max(60, (xAxis.convertToPixel(to) - x) * 0.6);
      return profile(from, to, x, w, yAxis);
    },
  });
  add({
    name: 'anchoredProfile', totalStep: 2,
    createPointFigures: ({ coordinates: c, xAxis, yAxis }) => {
      if (!c.length) return [];
      const [from] = span(xAxis, c[0].x, c[0].x), to = projection.bars().length - 1, x = xAxis.convertToPixel(from);
      return profile(from, to, x, Math.max(80, (xAxis.convertToPixel(to) - x) * 0.4), yAxis);
    },
  });

  const arrow = (a, b) => {
    const t = Math.atan2(b.y - a.y, b.x - a.x), head = (o) => ({ x: b.x - 8 * Math.cos(t + o), y: b.y - 8 * Math.sin(t + o) });
    return [path([a, b]), path([head(0.5), b, head(-0.5)])];
  };
  const elapsed = (ms) => { const m = Math.round(Math.abs(ms) / 60000); return m >= 1440 ? `${(m / 1440).toFixed(1)} days` : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };
  const ruler = (name, price, date) => add({
    name, totalStep: 3,
    createPointFigures: ({ coordinates: c, overlay, precision, xAxis }) => {
      if (c.length < 2) return [];
      const [a, b] = overlay.points, out = [rect(c[0], c[1], 'rgba(41,98,255,.15)', BLUE)], mx = (c[0].x + c[1].x) / 2, my = (c[0].y + c[1].y) / 2;
      const words = [];
      if (price) { out.push(...arrow({ x: mx, y: c[0].y }, { x: mx, y: c[1].y })); const d = b.value - a.value; words.push(`${d.toFixed(precision.price)} (${(d / a.value * 100).toFixed(2)}%)`); }
      if (date) {
        out.push(...arrow({ x: c[0].x, y: my }, { x: c[1].x, y: my }));
        const i = Math.round(xAxis.convertFromPixel(c[0].x)), j = Math.round(xAxis.convertFromPixel(c[1].x));
        words.push(`${j - i} bars${a.timestamp && b.timestamp ? `, ${elapsed(b.timestamp - a.timestamp)}` : ''}`);
      }
      out.push(text(mx, Math.max(c[0].y, c[1].y) + 12, words.join('  |  '), '#fff', BLUE, 'center'));
      return out;
    },
  });
  ruler('priceRange', true, false);
  ruler('dateRange', false, true);

  add({
    name: 'measure', totalStep: 3,
    createPointFigures: ({ coordinates: c, overlay, precision }) => {
      if (c.length < 2) return [];
      const [a, b] = overlay.points, d = b.value - a.value, color = d >= 0 ? BLUE : '#f23645';
      const bars = b.dataIndex != null && a.dataIndex != null ? `, ${b.dataIndex - a.dataIndex} bars` : '';
      return [rect(c[0], c[1], d >= 0 ? 'rgba(41,98,255,.2)' : 'rgba(242,54,69,.2)', color),
        text((c[0].x + c[1].x) / 2, c[1].y + (d >= 0 ? -12 : 12), `${d.toFixed(precision.price)} (${(d / a.value * 100).toFixed(2)}%)${bars}`, '#fff', color, 'center')];
    },
  });

  add({
    name: 'note', totalStep: 2,
    createPointFigures: ({ coordinates: c, overlay }) => (c.length ? [{ ...text(c[0].x, c[0].y, overlay.extendData?.text || 'Text', '#d1d4dc', 'transparent', 'left', overlay.extendData?.size || 13), ignoreEvent: false }] : []),
  });

  add({
    name: 'brush', totalStep: 2, needDefaultPointFigure: false,
    createPointFigures: ({ coordinates: c }) => (c.length > 1 ? [path(c, 2)] : []),
  });
}
