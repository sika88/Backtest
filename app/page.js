'use client';
import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { supabase, listAccounts, createAccount, deleteAccount, saveCandles, loadCandles, candleCache, prefs } from '../lib/store';
import { INTERVALS, downloadHistory } from '../lib/twelvedata';
import { SYMBOLS, newState, stats } from '../lib/engine';
import { parseCSV, demoBars } from '../lib/data';

const Replay = dynamic(() => import('./Replay'), { ssr: false });
const day = (t) => new Date(t).toISOString().slice(0, 10);

export default function Home() {
  const [user, setUser] = useState(supabase ? undefined : 'local');
  const [open, setOpen] = useState(null);
  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setUser(data.session?.user.id ?? null));
    const { data } = supabase.auth.onAuthStateChange((_, s) => setUser(s?.user.id ?? null));
    return () => data.subscription.unsubscribe();
  }, []);
  if (user === undefined) return <div className="wrap">Loading…</div>;
  if (!user) return <Login />;
  if (open) return <Replay account={open.account} bars={open.bars} demo={open.demo} source={open.source} onExit={() => setOpen(null)} />;
  return <Accounts onOpen={setOpen} />;
}

function Login() {
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [msg, setMsg] = useState('');
  async function go(signUp) {
    setMsg('Please wait…');
    const { data, error } = await supabase.auth[signUp ? 'signUp' : 'signInWithPassword']({ email, password });
    setMsg(error ? error.message : signUp && !data.session ? 'Check your email to confirm, then sign in.' : '');
  }
  return (
    <form className="wrap card" style={{ maxWidth: 360, marginTop: 80 }} onSubmit={(e) => { e.preventDefault(); go(false); }}>
      <h2>Agushie Replay</h2>
      <label>Email<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <label>Password<input type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      <p className="row"><button className="primary">Sign in</button><button type="button" onClick={() => go(true)}>Create account</button></p>
      <p className="muted">{msg}</p>
    </form>
  );
}

function Accounts({ onOpen }) {
  const [list, setList] = useState(null), [msg, setMsg] = useState('');
  const [f, setF] = useState({ name: 'My account', kind: 'personal', balance: 10000, symbol: 'XAUUSD', start: '', spread: SYMBOLS.XAUUSD.spread, commission: 0,
    source: 'local', interval: '5min', profitTargetPct: 8, dailyLossPct: 5, maxDrawdownPct: 10, drawdownType: 'static', minDays: 4 });
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value, ...(k === 'symbol' && { spread: SYMBOLS[e.target.value].spread }) }));
  const refresh = () => listAccounts().then(setList).catch((e) => setMsg(e.message));
  useEffect(() => { refresh(); }, []);
  const [key, setKey] = useState(() => prefs.get('tdKey', ''));

  // state says where this simulation's prices come from
  async function candles(symbol, state, replayTime) {
    if (state.source === 'auto') {
      if (!key.trim()) throw new Error('Paste your free Twelve Data API key in the form first');
      const bars = await downloadHistory({ symbol, interval: state.interval, start: state.dataFrom, until: replayTime, key: key.trim(), cache: candleCache, onStatus: setMsg });
      if (bars.length < 2) throw new Error('No prices were returned for those dates. Try a later start date.');
      return { bars, demo: false, source: 'Twelve Data prices' };
    }
    const own = state.source === 'demo' ? null : await loadCandles(symbol);
    if (state.source === 'file' && !own) throw new Error(`Import a ${symbol} price file first`);
    return own ? { bars: own, demo: false } : { bars: demoBars(symbol, 420, state.demoFrom), demo: true };
  }
  async function run(fn) { setMsg('Working…'); try { await fn(); setMsg(''); } catch (e) { setMsg(e.message); } }

  const create = (e) => { e.preventDefault(); run(async () => {
    const picked = f.start ? Date.parse(f.start) : null;
    if (f.source === 'auto' && picked === null) throw new Error('Choose a replay start date');
    const data = {
      source: f.source,
      ...(f.source === 'auto' && { interval: f.interval, dataFrom: picked }),
      ...(f.source === 'local' && picked !== null && { demoFrom: picked - 120 * 864e5 }),
    };
    const loaded = await candles(f.symbol, data);
    const { bars } = loaded;
    let i = picked === null ? Math.floor(bars.length * 0.6) : bars.findIndex((b) => b.timestamp >= picked);
    const range = `${day(bars[0].timestamp)} to ${day(bars[bars.length - 1].timestamp)}`;
    if (i < 0 || (picked !== null && picked < Date.parse(day(bars[0].timestamp))))
      throw new Error(`The ${f.symbol} prices cover ${range}. Pick a date in that range.`);
    i = Math.max(i, 1);
    const rules = f.kind === 'prop' ? { profitTargetPct: +f.profitTargetPct, dailyLossPct: +f.dailyLossPct, maxDrawdownPct: +f.maxDrawdownPct, drawdownType: f.drawdownType, minDays: +f.minDays } : null;
    const t = bars[i - 1].timestamp;
    const account = await createAccount({ name: f.name, symbol: f.symbol, timeframe: '15m', startTime: t, replayTime: t,
      state: { ...newState({ kind: f.kind, balance: +f.balance, rules, spread: +f.spread, commission: +f.commission }), ...data } });
    onOpen({ account, ...loaded });
  }); };

  const importFile = (e) => { const file = e.target.files[0]; if (!file) return; const offset = +document.getElementById('tz').value; run(async () => {
    const bars = parseCSV(await file.text(), offset);
    await saveCandles(f.symbol, bars);
    alert(`Saved ${bars.length.toLocaleString()} ${f.symbol} candles, ${day(bars[0].timestamp)} to ${day(bars[bars.length - 1].timestamp)}`);
  }); e.target.value = ''; };

  const num = (k, label, step = 'any') => <label>{label}<input type="number" step={step} min="0" required value={f[k]} onChange={set(k)} /></label>;
  return (
    <div className="wrap">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2>Agushie Replay</h2>
        {supabase ? <button onClick={() => supabase.auth.signOut()}>Sign out</button> : <span className="muted">Local mode: saved in this browser only</span>}
      </div>
      <p className="err">{msg}</p>
      <form className="card" onSubmit={create}>
        <h3>New simulation</h3>
        <div className="grid">
          <label>Name<input required value={f.name} onChange={set('name')} /></label>
          <label>Type<select value={f.kind} onChange={set('kind')}><option value="personal">Personal</option><option value="prop">Prop firm challenge</option></select></label>
          {num('balance', 'Starting balance ($)')}
          <label>Market<select value={f.symbol} onChange={set('symbol')}>{Object.keys(SYMBOLS).map((s) => <option key={s}>{s}</option>)}</select></label>
          <label>Price data<select value={f.source} onChange={set('source')}><option value="local">My file, or practice data</option><option value="auto">Real prices (Twelve Data key)</option></select></label>
          {f.source === 'auto' && <label>Candle detail<select value={f.interval} onChange={set('interval')}>{Object.entries(INTERVALS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label>}
          <label>Replay start date<input type="date" required={f.source === 'auto'} min={f.source === 'auto' ? '2020-07-01' : undefined} value={f.start} onChange={set('start')} /></label>
          {num('spread', 'Spread (price)')}
          {num('commission', 'Commission per lot ($)')}
          {f.kind === 'prop' && <>
            {num('profitTargetPct', 'Profit target %')}{num('dailyLossPct', 'Daily loss limit %')}{num('maxDrawdownPct', 'Max drawdown %')}
            <label>Drawdown type<select value={f.drawdownType} onChange={set('drawdownType')}><option value="static">Static</option><option value="trailing">Trailing</option></select></label>
            {num('minDays', 'Min trading days', 1)}
          </>}
        </div>
        {f.source === 'auto' && <p className="row">
          <label style={{ flex: 1, minWidth: 220 }}>Twelve Data API key (for real prices)<input type="password" autoComplete="off" value={key} onChange={(e) => { setKey(e.target.value); prefs.set('tdKey', e.target.value); }} /></label>
          <a href="https://twelvedata.com" target="_blank" rel="noreferrer" style={{ color: '#7ea2ff' }}>Get a free key</a>
        </p>}
        <p><button className="primary">Start replay</button></p>
      </form>
      <div className="card">
        <h3>Price data for {f.symbol}</h3>
        <p className="muted">Optional. Import a CSV (MT5 export, for example), and new simulations for that market will use it.</p>
        <div className="row">
          <label>File time zone (hours from UTC)<input id="tz" type="number" defaultValue="0" step="0.5" /></label>
          <input type="file" accept=".csv,.txt" onChange={importFile} />
        </div>
      </div>
      {list?.map((a) => (
        <div className="card row" key={a.id} style={{ justifyContent: 'space-between' }}>
          <div><b>{a.name}</b> <span className="muted">{a.symbol} · {a.state.kind} · {a.state.status}</span><br />
            ${a.state.balance.toFixed(2)} · {stats(a.state).trades} trades · replay at {day(a.replayTime)}</div>
          <div className="row">
            <button onClick={() => run(async () => onOpen({ account: a, ...(await candles(a.symbol, a.state, a.replayTime)) }))}>Open</button>
            <button onClick={() => confirm(`Delete "${a.name}" and its trades?`) && run(async () => { await deleteAccount(a.id); await refresh(); })}>Delete</button>
          </div>
        </div>
      ))}
    </div>
  );
}
