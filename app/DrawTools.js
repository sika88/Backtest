'use client';
import { useEffect, useRef, useState } from 'react';
import { registerDrawings } from '../lib/drawings';

const GROUPS = [
  { icon: 'trend', title: 'Lines and shapes', items: [['segment', 'Trend line'], ['rayLine', 'Ray'], ['straightLine', 'Extended line'], ['horizontalStraightLine', 'Horizontal line'], ['horizontalRayLine', 'Horizontal ray'], ['verticalStraightLine', 'Vertical line'], ['rectangle', 'Rectangle'], ['parallelStraightLine', 'Parallel channel']] },
  { icon: 'fib', title: 'Fibonacci', items: [['fibonacciLine', 'Fib retracement']] },
  { icon: 'pattern', title: 'Patterns', items: [['xabcd', 'XABCD pattern'], ['abcd', 'ABCD pattern']] },
  { icon: 'position', title: 'Position', items: [['position', 'Long / short (entry, stop, target)']] },
  { icon: 'brush', title: 'Brush', items: [['brush', 'Brush']] },
  { icon: 'text', title: 'Text', items: [['note', 'Text']] },
  { icon: 'emoji', title: 'Emoji', items: ['🚀', '✅', '❌', '⚠️', '🔥', '👀'].map((e) => [`note:${e}`, e]) },
  { icon: 'ruler', title: 'Measure', items: [['measure', 'Measure']] },
];
const PATHS = {
  cursor: 'M12 3v7M12 14v7M3 12h7M14 12h7', trend: 'M5 19L19 5M3 21a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0M18 3a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0',
  fib: 'M3 5h18M3 10h18M3 15h18M3 20h18', pattern: 'M3 18L8 6l4 9l5-9l4 12', position: 'M3 5h18M3 19h18M8 12h13M5 9v6',
  brush: 'M4 20c4 0 3-4 6-5M10 15L20 4', text: 'M5 6V4h14v2M12 4v16M9 20h6', emoji: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M8 14q4 4 8 0M9 9v1M15 9v1',
  ruler: 'M3 16L16 3l5 5L8 21zM7 12l2 2M10 9l2 2M13 6l2 2', zoom: 'M10 4a6 6 0 1 0 0 12a6 6 0 1 0 0-12M15 15l6 6M10 7v6M7 10h6',
  magnet: 'M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4z', stay: 'M4 20l3-1L17 9l-3-3L4 16zM16 17h5v4h-5zM17 17v-2h3v2',
  lock: 'M6 11h12v9H6zM9 11V7a3 3 0 0 1 6 0v4', eye: 'M2 12q10-12 20 0q-10 12-20 0M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
};
const Icon = ({ name }) => <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d={PATHS[name]} /></svg>;

// chart: ref to the KLineChart instance. store: ref to the saved simulation state.
export default function DrawTools({ chart, store, ms, loads, onPlace, onChange }) {
  const [menu, setMenu] = useState(null), [tool, setTool] = useState(null);
  const [magnet, setMagnet] = useState(false), [stay, setStay] = useState(false), [locked, setLocked] = useState(false), [hidden, setHidden] = useState(false);
  const opts = useRef({}); opts.current = { magnet, stay, locked, hidden, ms };
  const pending = useRef(null), rebuilding = useRef(false), stroke = useRef(null), ink = useRef(null);
  const list = () => (store.current.drawings ||= []);
  const place = useRef(onPlace); place.current = onPlace; // always the latest price and balance

  const mode = () => (opts.current.magnet ? 'weak_magnet' : 'normal');
  const lastBar = () => { const d = chart.current.getDataList(); return { n: d.length - 1, t: d[d.length - 1].timestamp }; };
  // saved points use time, so drawings stay in place on every timeframe
  const toSaved = (points) => points.map((p) => {
    const { n, t } = lastBar();
    const future = p.dataIndex != null && p.dataIndex > n;
    return { t: future ? t + (p.dataIndex - n) * opts.current.ms : p.timestamp ?? t, v: p.value };
  });
  const toChart = (points) => points.map((p) => {
    const { n, t } = lastBar();
    return p.t > t ? { dataIndex: n + Math.round((p.t - t) / opts.current.ms), value: p.v } : { timestamp: p.t, value: p.v };
  });

  function record(o) {
    const item = { id: o.id, name: o.name, points: toSaved(o.points), extendData: o.extendData };
    const i = list().findIndex((d) => d.id === o.id);
    if (i < 0) list().push(item); else list()[i] = item;
    onChange();
  }
  const events = (keep) => ({
    onPressedMoveEnd: ({ overlay }) => {
      if (keep) record(overlay);
      return false;
    },
    onClick: ({ overlay, figureKey }) => {
      if (overlay.name !== 'position' || figureKey !== 'place' || pending.current === overlay.id) return false;
      const [entry, stop, target] = overlay.points.map((p) => p.value), levels = `${entry},${stop},${target}`;
      if (overlay.extendData?.placed !== levels) {
        if (place.current({ entry, stop, target })) {
          overlay.extendData = { placed: levels };
          record(overlay);
          chart.current.overrideOverlay({ id: overlay.id, extendData: { placed: levels } });
        }
      }
      return false;
    },
    onRemoved: ({ overlay }) => {
      if (rebuilding.current || overlay.id === pending.current) return false;
      const i = list().findIndex((d) => d.id === overlay.id);
      if (i >= 0) { list().splice(i, 1); onChange(); }
      return false;
    },
  });
  const create = (o) => chart.current.createOverlay({ groupId: 'draw', ...(o.name === 'fibonacciLine' && { styles: { text: { color: '#7ea2ff', backgroundColor: 'transparent', borderColor: 'transparent' } } }), lock: opts.current.locked, visible: !opts.current.hidden, mode: mode(), ...o }, 'candle_pane');

  function cancel() {
    if (pending.current) { const id = pending.current; chart.current.removeOverlay(id); pending.current = null; }
    setTool(null); setMenu(null);
  }

  function start(key) {
    cancel();
    const [name, emoji] = key.split(':');
    setTool(key);
    if (name === 'brush') return;
    const keep = name !== 'measure';
    if (!keep) chart.current.removeOverlay({ name: 'measure' });
    pending.current = create({
      name, ...(emoji && { extendData: { text: emoji, size: 22 } }), ...events(keep),
      onDrawEnd: ({ overlay }) => {
        pending.current = null;
        if (name === 'note' && !emoji) {
          const value = window.prompt('Text to place on the chart');
          if (!value) { setTimeout(() => chart.current.removeOverlay(overlay.id)); setTool(null); return false; }
          overlay.extendData = { text: value };
          setTimeout(() => chart.current.overrideOverlay({ id: overlay.id, extendData: { text: value } }));
        }
        if (keep) record(overlay);
        if (opts.current.stay) setTimeout(() => start(key)); else setTool(null);
        return false;
      },
    });
  }

  // put saved drawings back after the timeframe changes (runs after the candles are reloaded)
  useEffect(() => {
    registerDrawings();
    const c = chart.current;
    rebuilding.current = true;
    c.removeOverlay({ groupId: 'draw' });
    rebuilding.current = false;
    pending.current = null; setTool(null);
    for (const d of list()) create({ id: d.id, name: d.name, extendData: d.extendData, points: toChart(d.points), ...events(true) });
  }, [loads]);

  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && cancel();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);

  const toggle = (value, set, override) => () => { set(!value); if (override) chart.current.overrideOverlay({ groupId: 'draw', ...override(!value) }); };
  const clear = () => {
    cancel();
    if (list().length && !confirm('Remove all drawings?')) return;
    rebuilding.current = true; chart.current.removeOverlay({ groupId: 'draw' }); rebuilding.current = false;
    list().length = 0; onChange();
  };

  // ---- brush: freehand on a transparent layer over the chart ----
  const at = (e) => { const r = e.currentTarget.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const brush = {
    onPointerDown: (e) => { e.currentTarget.setPointerCapture(e.pointerId); stroke.current = [at(e)]; },
    onPointerMove: (e) => {
      if (!stroke.current) return;
      stroke.current.push(at(e));
      ink.current.setAttribute('points', stroke.current.map((p) => `${p.x},${p.y}`).join(' '));
    },
    onPointerUp: () => {
      const pixels = stroke.current || []; stroke.current = null; ink.current.setAttribute('points', '');
      if (pixels.length > 1) {
        const step = Math.ceil(pixels.length / 80); // keep saved strokes small
        const sample = pixels.filter((_, i) => i % step === 0 || i === pixels.length - 1);
        const saved = toSaved(chart.current.convertFromPixel(sample, { paneId: 'candle_pane' }));
        const id = create({ name: 'brush', points: toChart(saved), ...events(true) });
        list().push({ id, name: 'brush', points: saved }); onChange();
      }
      if (!opts.current.stay) setTool(null);
    },
  };

  const button = (icon, title, onClick, on) => <button key={icon} className={on ? 'tool on' : 'tool'} title={title} aria-label={title} onClick={onClick}><Icon name={icon} /></button>;
  return (
    <>
      <div className="tools">
        {button('cursor', 'Cursor (Esc)', cancel, !tool)}
        {GROUPS.map((g) => (
          <div key={g.icon} className="group">
            {button(g.icon, g.title, () => (g.items.length === 1 ? start(g.items[0][0]) : setMenu(menu === g.icon ? null : g.icon)), g.items.some(([k]) => k === tool))}
          </div>
        ))}
        {button('zoom', 'Zoom in', () => chart.current.setBarSpace(chart.current.getBarSpace() * 1.3))}
        <hr />
        {button('magnet', 'Magnet: snap to candle prices', toggle(magnet, setMagnet, (on) => ({ mode: on ? 'weak_magnet' : 'normal' })), magnet)}
        {button('stay', 'Keep the tool selected after drawing', toggle(stay, setStay), stay)}
        {button('lock', 'Lock all drawings', toggle(locked, setLocked, (on) => ({ lock: on })), locked)}
        {button('eye', 'Hide or show drawings', toggle(hidden, setHidden, (on) => ({ visible: !on })), hidden)}
        <hr />
        {button('trash', 'Remove all drawings (right-click removes one)', clear)}
      </div>
      {menu && (
        <div className="menu" style={{ top: 4 + (GROUPS.findIndex((g) => g.icon === menu) + 1) * 34 }}>
          {GROUPS.find((g) => g.icon === menu).items.map(([k, label]) => <button key={k} onClick={() => start(k)}>{label}</button>)}
        </div>
      )}
      {tool === 'brush' && <svg className="ink" {...brush}><polyline ref={ink} fill="none" stroke="#2962ff" strokeWidth="2" /></svg>}
    </>
  );
}
