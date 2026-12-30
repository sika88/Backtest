'use client';
import { useEffect, useRef, useState } from 'react';
import { init, dispose, registerIndicator } from 'klinecharts';
import { SYMBOLS, planOrder, placeOrder, closeMarket, step, rewind, equity, floors, stats } from '../lib/engine';
import { TF, resample, bucketStart } from '../lib/data';
import { createRuntime } from '../lib/indicator';
import DrawTools from './DrawTools';
import { projection } from '../lib/drawings';
import { saveAccount, listIndicators, addIndicator, removeIndicator, prefs } from '../lib/store';
import { code as scalpCode } from '../lib/agushie-scalp';
import scalpInputs from '../lib/agushie-scalp.inputs.json';

const BUILTIN = { id: 'scalp', name: 'Agushie Scalp', code: scalpCode, inputs: scalpInputs };
const MAX_BARS = 4000;
const money = (v) => `${v < 0 ? '-' : ''}$${Math.abs(v).toFixed(2)}`;
const when = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');
// inputs may be a definition list (like Agushie Scalp) or a plain { key: value } object
const defaults = (inputs) => Array.isArray(inputs) ? Object.fromEntries(inputs.map((i) => [i.id, i.defval])) : inputs || {};

export default function Replay({ account, bars, demo, source, onExit }) {
  const sym = SYMBOLS[account.symbol];
  const el = useRef(null), chart = useRef(null), loaded = useRef([]), runtime = useRef(null), stepRef = useRef(null);
  const acc = useRef(structuredClone(account));
  const cursor = useRef((() => { const i = bars.findIndex((b) => b.timestamp > account.replayTime); return i < 0 ? bars.length : i; })());
  const live = useRef(cursor.current); // furthest candle reached; the cursor is behind it while looking back
  const [jump, setJump] = useState(0); // bumps to reload the chart after stepping back
  const [, setTick] = useState(0);
  const render = () => setTick((t) => t + 1);
  const [tf, setTf] = useState(account.timeframe), [playing, setPlaying] = useState(0), [speed, setSpeed] = useState(2);
  const [msg, setMsg] = useState(''), [order, setOrder] = useState({ type: 'market', lots: 0.1, price: '', sl: '', tp: '' });
  const [indicators, setIndicators] = useState([BUILTIN]), [active, setActive] = useState(() => prefs.get('active', ['scalp']));
  const [overrides, setOverrides] = useState(() => prefs.get('inputs', {}));
  const [riskPct, setRiskPct] = useState(() => prefs.get('riskPct', 1));
  const [modal, setModal] = useState(null);
  const [loads, setLoads] = useState(0); // counts candle reloads, so drawings are re-placed after each one
  const [bottom, setBottom] = useState(() => prefs.get('bottom', 140));
  // drag the divider to resize the trades table; double-click hides or restores it
  const resize = (h) => { const v = Math.round(Math.max(0, Math.min(h, window.innerHeight * 0.6))); setBottom(v); prefs.set('bottom', v); };

  const s = acc.current.state;
  const bar = bars[cursor.current - 1];
  const now = bars[live.current - 1]; // account values always use the latest price reached
  const back = cursor.current < live.current;
  const base = bars.length > 1 ? Math.max(1, Math.round(Math.min(...bars.slice(1, 50).map((b, i) => b.timestamp - bars[i].timestamp)) / 60000)) : 1;

  const save = () => saveAccount(acc.current).catch((e) => setMsg(`Not saved: ${e.message}`));

  const syncData = () => Object.assign(runtime.current.data, { base: bars, cursor: cursor.current, chartMs: TF[tf] * 60000, digits: sym.digits });

  // chart set-up
  useEffect(() => {
    runtime.current = createRuntime();
    const c = init(el.current, { styles: { grid: { horizontal: { color: '#1c2130' }, vertical: { color: '#1c2130' } } } });
    chart.current = c;
    c.setPriceVolumePrecision(sym.digits, 0);
    c.setTimezone('Etc/UTC');
    c.setOffsetRightDistance(100);
    // lines for your own orders and positions
    registerIndicator({
      name: 'My trades', shortName: '', figures: [], calc: (l) => l.map(() => ({})),
      draw: (a) => {
        const bv = runtime.current.bv, st = acc.current.state, n = a.kLineDataList.length;
        const line = (price, color, text) => {
          if (price == null) return;
          bv.line(a, { fromIndex: n - 30, toIndex: n + 4, price, color, width: 1, dash: [4, 3] });
          bv.label(a, { index: n + 4, price, text, color: '#fff', background: color, baseline: 'middle', size: 10 });
        };
        for (const p of [...st.positions, ...st.orders]) {
          line(p.entry, '#2962ff', `${p.side.toUpperCase()} ${p.lots}${p.openedAt ? '' : ' ' + p.type}`);
          line(p.sl, '#f23645', 'SL'); line(p.tp, '#089981', 'TP');
        }
        return false;
      },
    });
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(el.current);
    listIndicators().then((l) => setIndicators([BUILTIN, ...l])).catch((e) => setMsg(e.message));
    return () => { ro.disconnect(); dispose(el.current); save(); };
  }, []);

  // load candles for the chosen timeframe
  useEffect(() => {
    syncData();
    const ms = TF[tf] * 60000;
    const from = Math.max(0, cursor.current - Math.ceil(MAX_BARS * ms / (base * 60000)));
    loaded.current = resample(bars, ms, from, cursor.current).slice(-MAX_BARS);
    chart.current.applyNewData(loaded.current.map((b) => ({ ...b })));
    acc.current.timeframe = tf;
    setLoads((n) => n + 1);
  }, [tf, jump]);

  // indicators
  useEffect(() => {
    const c = chart.current, errors = [];
    c.removeIndicator('candle_pane');
    syncData();
    for (const ind of indicators.filter((i) => active.includes(i.id))) {
      try {
        const t = runtime.current.load(ind.code, ind.name, { ...defaults(ind.inputs), ...overrides[ind.id] }, setMsg);
        registerIndicator(t);
        c.createIndicator({ name: t.name, extendData: t.extendData }, true, { id: 'candle_pane' });
      } catch (e) { errors.push(`${ind.name}: ${e.message}`); }
    }
    c.createIndicator('My trades', true, { id: 'candle_pane' });
    if (errors.length) setMsg(errors.join(' | '));
    prefs.set('active', active); prefs.set('inputs', overrides);
  }, [indicators, active, overrides, tf]);

  const redrawTrades = () => chart.current.overrideIndicator({ name: 'My trades', extendData: Date.now() + Math.random() }, 'candle_pane');

  function advance() {
    if (cursor.current >= bars.length) { setPlaying(0); setMsg('End of data'); return; }
    const ms = TF[tf] * 60000, bucket = bucketStart(bars[cursor.current].timestamp, ms);
    const before = s.closed.length + s.positions.length, status = s.status;
    while (cursor.current < bars.length && bucketStart(bars[cursor.current].timestamp, ms) === bucket) {
      // candles you have already been through are only shown again, not traded again
      if (cursor.current >= live.current) { step(s, bars[cursor.current], sym.contract); live.current++; }
      cursor.current++;
    }
    acc.current.replayTime = bars[live.current - 1].timestamp;
    let from = cursor.current - 1;
    while (from > 0 && bucketStart(bars[from - 1].timestamp, ms) === bucket) from--;
    const [candle] = resample(bars, ms, from, cursor.current);
    syncData();
    chart.current.updateData(candle);
    if (s.status !== status) { setPlaying(0); setMsg(s.reason); save(); }
    else if (before !== s.closed.length + s.positions.length) save();
    render();
  }

  function retreat() {
    const ms = TF[tf] * 60000, bucket = bucketStart(bars[cursor.current - 1].timestamp, ms);
    let i = cursor.current - 1;
    while (i > 0 && bucketStart(bars[i - 1].timestamp, ms) === bucket) i--;
    if (i < 1) { setPlaying(0); setMsg('Start of data'); return; }
    cursor.current = i;
    setMsg('');
    setJump((n) => n + 1);
  }

  function returnToLatest() {
    setPlaying(0); setMsg('');
    cursor.current = live.current;
    setJump((n) => n + 1);
  }

  // If you are looking back, make the candle on screen the latest one. Returns false if you say no.
  function restartHere() {
    if (cursor.current >= live.current) return true;
    setPlaying(0);
    const { removed, undone } = rewind(structuredClone(s), bars, cursor.current, sym.contract);
    if ((removed || undone) && !confirm(`Restart from this candle? ${removed} later trade(s) or order(s) will be deleted and ${undone} will be open or pending again.`)) return false;
    rewind(s, bars, cursor.current, sym.contract);
    for (const d of s.drawings || []) if (d.extendData?.placed) delete d.extendData.placed;
    live.current = cursor.current;
    acc.current.replayTime = bars[cursor.current - 1].timestamp;
    acc.current.resetTrades = true;
    setMsg('');
    setJump((n) => n + 1);
    changed();
    return true;
  }
  // the account as it would be at the candle on screen, to check an order before changing anything
  function stateHere() {
    const copy = structuredClone(s);
    if (cursor.current < live.current) rewind(copy, bars, cursor.current, sym.contract);
    return copy;
  }
  const backRef = useRef(null);
  backRef.current = retreat;
  stepRef.current = advance;

  useEffect(() => {
    if (!playing) { if (chart.current) save(); return; }
    const t = setInterval(() => (playing > 0 ? stepRef : backRef).current(), 1000 / speed);
    const autosave = setInterval(save, 5000);
    return () => { clearInterval(t); clearInterval(autosave); };
  }, [playing, speed, tf]);

  useEffect(() => {
    const key = (e) => {
      if (/INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target.tagName)) return;
      if (e.key === 'ArrowRight') stepRef.current();
      if (e.key === 'ArrowLeft') backRef.current();
      if (e.key === ' ') { e.preventDefault(); setPlaying((p) => (p ? 0 : 1)); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  const changed = () => { redrawTrades(); save(); render(); };
  function trade(side) {
    const n = (v) => (v === '' ? null : +v);
    const req = { side, type: order.type, lots: +order.lots, price: n(order.price), sl: n(order.sl), tp: n(order.tp) };
    const here = bars[cursor.current - 1];
    const err = placeOrder(stateHere(), req, here);
    if (err) return setMsg(err);
    if (!restartHere()) return;
    placeOrder(s, req, here);
    setMsg(`${side.toUpperCase()} ${order.type} placed: ${req.lots} lots`);
    changed();
  }

  // projections drawn on the chart: size by risk % of balance, then place with one click
  projection.plan = (levels) => planOrder(levels, { bid: bars[cursor.current - 1].close, spread: s.spread, contract: sym.contract, risk: s.balance * (+riskPct || 0) / 100 });
  Object.assign(projection, { balance: s.balance, price: bars[cursor.current - 1].close, contract: sym.contract });
  function placeProjection(levels) {
    const here = bars[cursor.current - 1], copy = stateHere();
    const p = planOrder(levels, { bid: here.close, spread: copy.spread, contract: sym.contract, risk: copy.balance * (+riskPct || 0) / 100 });
    const err = p.error || placeOrder(copy, p, here);
    if (err) { setMsg(err); return false; }
    if (!restartHere()) return false;
    placeOrder(s, p, here);
    setMsg(`${p.side.toUpperCase()} ${p.type} placed: ${p.lots} lots`);
    changed();
    return true;
  }
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(''), 6000); return () => clearTimeout(t); }, [msg]);
  useEffect(() => { prefs.set('riskPct', riskPct); if (loads) redrawTrades(); }, [riskPct]);

  const eq = equity(s, now.close, sym.contract), st = stats(s), fl = floors(s);
  const risk = order.sl !== '' ? Math.abs((order.type === 'market' ? bar.close : +order.price) - +order.sl) * +order.lots * sym.contract : null;
  const field = (k, label) => <label>{label}<input type="number" step="any" value={order[k]} onChange={(e) => setOrder({ ...order, [k]: e.target.value })} /></label>;
  const stat = (label, value, cls) => <div className="row" style={{ justifyContent: 'space-between' }}><span className="muted">{label}</span><b className={cls}>{value}</b></div>;

  const [side, setSide] = useState(() => prefs.get('side', 290));
  // same for the order panel; below 180px it closes completely
  const resizeSide = (w) => { const v = w < 180 ? 0 : Math.round(Math.min(w, 420)); setSide(v); prefs.set('side', v); };

  return (
    <div className="replay" style={{ '--bottom': `${bottom}px`, '--side': `${side}px` }}>
      <div className="bar row">
        <button onClick={async () => { setPlaying(0); await save(); onExit(); }}>← Back</button>
        <b>{account.symbol}</b>
        {Object.keys(TF).filter((t) => TF[t] >= base).map((t) => <button key={t} className={t === tf ? 'primary' : ''} onClick={() => setTf(t)}>{t}</button>)}
        <button onClick={retreat} disabled={!!playing}>‹ Prev candle</button>
        <button onClick={() => setPlaying(playing < 0 ? 0 : -1)}>{playing < 0 ? '❚❚ Pause' : '◀ Reverse'}</button>
        <button onClick={() => setPlaying(playing > 0 ? 0 : 1)}>{playing > 0 ? '❚❚ Pause' : '▶ Play'}</button>
        <button onClick={advance} disabled={!!playing}>Next candle ›</button>
        <select value={speed} onChange={(e) => setSpeed(+e.target.value)}>{[1, 2, 5, 10].map((v) => <option key={v} value={v}>{v} candles/s</option>)}</select>
        {back && <><button className="primary" onClick={returnToLatest}>Return to latest</button><button onClick={restartHere}>Trade from here</button></>}
        <button onClick={() => setModal('ind')}>Indicators</button>
        <span className="muted">{when(bar.timestamp)} UTC</span>
        {demo && <span className="err">RANDOM practice data</span>}
        {source && <span className="muted">{source}</span>}
        {bar.timestamp - bars[0].timestamp < 30 * 864e5 && <span className="err">Little history here: indicators may be blank. Start a new simulation with a later date.</span>}
      </div>
      <div className="chart">
        <div className="canvas" ref={el} />
        {msg && <button className={msg.includes(' placed:') ? 'toast up' : 'toast err'} onClick={() => setMsg('')}>{msg}</button>}
        {loads > 0 && <DrawTools chart={chart} store={{ current: s }} ms={TF[tf] * 60000} loads={loads} onPlace={placeProjection} onChange={save} />}
      </div>
      <div className="vsplit" title="Drag to resize. Double-click to hide or show."
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && resizeSide(window.innerWidth - e.clientX - 5)}
        onDoubleClick={() => resizeSide(side > 0 ? 0 : 290)} />
      <div className={side ? 'side' : 'side closed'}>
        {back && <p className="muted">Looking back. Placing a trade restarts from this candle.</p>}
        <div className="card">
          {stat('Balance', money(s.balance))}
          {stat('Equity', money(eq), eq >= s.start ? 'up' : 'down')}
          {fl && <>
            {stat('Status', s.status, s.status === 'failed' ? 'down' : 'up')}
            {stat('Target balance', money(fl.target))}
            {stat('Daily loss floor', money(fl.daily))}
            {stat('Max drawdown floor', money(fl.max))}
            {stat('Trading days', `${s.days.length} / ${s.rules.minDays}`)}
          </>}
        </div>
        <div className="card">
          <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)' }}>
            <label>Order<select value={order.type} onChange={(e) => setOrder({ ...order, type: e.target.value })}><option value="market">Market</option><option value="limit">Limit</option><option value="stop">Stop</option></select></label>
            {field('lots', 'Lots')}
            {order.type !== 'market' && field('price', 'Price')}
            {field('sl', 'Stop loss')}{field('tp', 'Take profit')}
            <label style={{ gridColumn: '1/-1' }}>Risk % per projection (sets the lots)<input type="number" min="0.1" step="0.1" value={riskPct} onChange={(e) => setRiskPct(e.target.value)} /></label>
          </div>
          <p className="muted">Bid {bar.close.toFixed(sym.digits)} · Ask {(bar.close + s.spread).toFixed(sym.digits)}{risk ? ` · Risk ≈ ${money(risk)}` : ''}</p>
          <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)' }}>
            <button className="buy" disabled={s.status !== 'active' && !back} onClick={() => trade('buy')}>Buy</button>
            <button className="sell" disabled={s.status !== 'active' && !back} onClick={() => trade('sell')}>Sell</button>
          </div>
        </div>
        <div className="card">
          {stat('Trades', st.trades)}{stat('Win rate', `${st.winRate.toFixed(0)}%`)}{stat('Net P&L', money(st.net), st.net >= 0 ? 'up' : 'down')}
          {stat('Profit factor', st.profitFactor?.toFixed(2) ?? '–')}{stat('Average R', st.avgR?.toFixed(2) ?? '–')}{stat('Max drawdown', money(st.maxDD))}
        </div>
      </div>
      <div className="split" title="Drag to resize. Double-click to hide or show."
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && resize(window.innerHeight - e.clientY - 5)}
        onDoubleClick={() => resize(bottom > 0 ? 0 : 140)} />
      <div className="bottom">
        <table>
          <thead><tr><th>Side</th><th>Lots</th><th>Entry</th><th>SL</th><th>TP</th><th>Exit</th><th>P&L</th><th>Time (UTC)</th><th>Note</th><th></th></tr></thead>
          <tbody>
            {[...s.positions, ...s.orders, ...[...s.closed].reverse()].map((p) => {
              const isClosed = p.exit != null, pending = !p.openedAt;
              const pnl = isClosed ? p.pnl - p.commission : pending ? null : (p.side === 'buy' ? now.close - p.entry : p.entry - now.close - s.spread) * p.lots * sym.contract - p.commission;
              return (
                <tr key={p.id}>
                  <td className={p.side === 'buy' ? 'up' : 'down'}>{p.side}{pending ? ` ${p.type}` : ''}</td><td>{p.lots}</td><td>{p.entry.toFixed(sym.digits)}</td>
                  <td>{p.sl?.toFixed(sym.digits) ?? '–'}</td><td>{p.tp?.toFixed(sym.digits) ?? '–'}</td>
                  <td>{isClosed ? `${p.exit.toFixed(sym.digits)} ${p.why}` : pending ? 'pending' : 'open'}</td>
                  <td className={pnl >= 0 ? 'up' : 'down'}>{pnl == null ? '–' : money(pnl)}</td>
                  <td>{p.openedAt ? when(p.openedAt) : '–'}</td>
                  <td><input style={{ width: 130, padding: 2 }} defaultValue={p.note} placeholder="Why this trade?" onBlur={(e) => { p.note = e.target.value; save(); }} /></td>
                  <td>{!isClosed && s.status === 'active' && !back && <button onClick={() => { if (pending) s.orders = s.orders.filter((o) => o.id !== p.id); else closeMarket(s, p.id, bar, sym.contract); changed(); }}>{pending ? 'Cancel' : 'Close'}</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {modal && <Indicators {...{ indicators, setIndicators, active, setActive, overrides, setOverrides }} onClose={() => setModal(null)} />}
    </div>
  );
}

function Indicators({ indicators, setIndicators, active, setActive, overrides, setOverrides, onClose }) {
  const [edit, setEdit] = useState(null), [add, setAdd] = useState({ name: '', code: '', inputs: '' }), [msg, setMsg] = useState('');
  async function submit() {
    try {
      if (!add.name.trim() || !add.code.trim()) throw new Error('Give a name and paste the code');
      if (indicators.some((i) => i.name === add.name.trim()) || add.name.trim() === 'My trades') throw new Error('That name is already used');
      const row = await addIndicator({ name: add.name.trim(), code: add.code, inputs: add.inputs.trim() ? JSON.parse(add.inputs) : {} });
      setIndicators([...indicators, row]); setActive([...active, row.id]); setAdd({ name: '', code: '', inputs: '' }); setMsg('Added');
    } catch (e) { setMsg(e.message); }
  }
  const current = indicators.find((i) => i.id === edit);
  const defs = current && Array.isArray(current.inputs) ? current.inputs : [];
  const set = (id, v) => setOverrides({ ...overrides, [edit]: { ...overrides[edit], [id]: v } });
  return (
    <div className="modal"><div className="card">
      <div className="row" style={{ justifyContent: 'space-between' }}><h3>Indicators</h3><button onClick={onClose}>Close</button></div>
      {indicators.map((i) => (
        <div className="row" key={i.id} style={{ marginBottom: 6 }}>
          <input type="checkbox" checked={active.includes(i.id)} onChange={(e) => setActive(e.target.checked ? [...active, i.id] : active.filter((x) => x !== i.id))} />
          <span style={{ flex: 1 }}>{i.name}</span>
          <button onClick={() => setEdit(edit === i.id ? null : i.id)}>Settings</button>
          {i.id !== 'scalp' && <button onClick={async () => { if (!confirm(`Remove ${i.name}?`)) return; await removeIndicator(i.id); setIndicators(indicators.filter((x) => x.id !== i.id)); }}>Remove</button>}
        </div>
      ))}
      {current && <div className="card">
        <div className="grid">{defs.map((d) => {
          const v = overrides[edit]?.[d.id] ?? d.defval;
          return <label key={d.id}>{d.name}
            {d.type === 'bool' ? <input type="checkbox" checked={v} onChange={(e) => set(d.id, e.target.checked)} />
              : d.type === 'color' ? <input type="color" value={v} onChange={(e) => set(d.id, e.target.value)} />
              : d.type === 'timeframe' ? <select value={v} onChange={(e) => set(d.id, e.target.value)}>{['1', '5', '15', '30', '60', '240', '1D', '1W'].map((t) => <option key={t}>{t}</option>)}</select>
              : <input type="number" defaultValue={v} min={d.min} max={d.max} step={d.step} onBlur={(e) => e.target.value !== '' && set(d.id, +e.target.value)} />}
          </label>;
        })}</div>
        {!defs.length && <p className="muted">This indicator has no setting definitions.</p>}
        <button onClick={() => { const { [edit]: _, ...rest } = overrides; setOverrides(rest); setEdit(null); }}>Reset to defaults</button>
      </div>}
      <h4>Add your own</h4>
      <p className="muted">Only paste code you wrote or trust: it runs with access to your signed-in session.</p>
      <input placeholder="Name" value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} />
      <textarea placeholder="Script (ends with: return { figures, calc, draw })" value={add.code} onChange={(e) => setAdd({ ...add, code: e.target.value })} />
      <textarea style={{ height: 80 }} placeholder="Inputs JSON (optional)" value={add.inputs} onChange={(e) => setAdd({ ...add, inputs: e.target.value })} />
      <div className="row"><button className="primary" onClick={submit}>Add indicator</button><span className="muted">{msg}</span></div>
    </div></div>
  );
}
