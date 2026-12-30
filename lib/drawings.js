// Drawing tools: extra KLineChart overlays on top of the built-in ones.
import { registerOverlay } from 'klinecharts';

const BLUE = '#2962ff';
// the replay screen sets this: (entry, stop, target) -> order plan
export const projection = { plan: null };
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

  // entry, stop, target: three clicks
  add({
    name: 'position', totalStep: 4,
    createPointFigures: ({ coordinates: c, overlay, precision }) => {
      if (c.length < 2) return [];
      const [e, s, t] = overlay.points, x1 = c[0].x, x2 = Math.max(x1 + 170, ...c.map((p) => p.x));
      const long = s.value < e.value, f = (v) => v.toFixed(precision.price);
      const away = (v) => `${f(Math.abs(v - e.value))} (${(Math.abs(v - e.value) / e.value * 100).toFixed(3)}%)`;
      const plan = c.length > 2 ? projection.plan?.({ entry: e.value, stop: s.value, target: t.value }) : null;
      const money = (v) => (plan && !plan.error ? `, ${v}` : '');
      const out = [rect({ x: x1, y: c[0].y }, { x: x2, y: c[1].y }, 'rgba(242,54,69,.2)', '#f23645'),
        text(x1 + 4, c[1].y, `Stop ${f(s.value)}  ${away(s.value)}${money(`-$${plan?.loss?.toFixed(2)}`)}`, '#fff', '#f23645')];
      if (c.length > 2) {
        const rr = Math.abs(t.value - e.value) / Math.abs(e.value - s.value || 1);
        const down = long ? 1 : -1; // keep the labels clear of the entry line
        out.push(rect({ x: x1, y: c[0].y }, { x: x2, y: c[2].y }, 'rgba(8,153,129,.2)', '#089981'),
          text(x1 + 4, c[2].y, `Target ${f(t.value)}  ${away(t.value)}${money(`+$${plan?.gain?.toFixed(2)}`)}`, '#fff', '#089981'),
          text(x1 + 4, c[0].y, `${long ? 'Long' : 'Short'} ${f(e.value)}  RR ${rr.toFixed(2)}${plan && !plan.error ? `  Lots ${plan.lots}` : ''}`, '#fff', BLUE));
        if (plan) {
          const placed = overlay.extendData?.placed === `${e.value},${s.value},${t.value}`;
          const label = plan.error || (placed ? 'Order placed ✓' : `▶ Place ${plan.side} ${plan.type === 'market' ? 'at market' : plan.type}`);
          out.push({ ...text(x1 + 4, c[0].y + down * 22, label, '#fff', plan.error ? '#8a6d1d' : placed ? '#555b6e' : '#00796b', 'left', 13), key: 'place', ignoreEvent: false });
        }
      }
      return out;
    },
  });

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
