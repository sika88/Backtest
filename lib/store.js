// Supabase when configured; otherwise everything stays in this browser (local mode).
import { createClient } from '@supabase/supabase-js';
import { parseCSV, toCSV } from './data';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
export const supabase = url && key ? createClient(url, key) : null;

const ls = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
};
export const prefs = ls;
const check = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

export async function listAccounts() {
  if (!supabase) return ls.get('accounts', []);
  const rows = check(await supabase.from('accounts').select('id,name,sessions(id,symbol,timeframe,start_time,replay_time,state)').order('created_at', { ascending: false }));
  return rows.filter((a) => a.sessions[0]).map((a) => {
    const s = a.sessions[0];
    return { id: a.id, name: a.name, sessionId: s.id, symbol: s.symbol, timeframe: s.timeframe, startTime: Date.parse(s.start_time), replayTime: Date.parse(s.replay_time), state: s.state };
  });
}

export async function createAccount(a) {
  if (!supabase) {
    const acc = { ...a, id: crypto.randomUUID() };
    ls.set('accounts', [acc, ...ls.get('accounts', [])]);
    return acc;
  }
  const s = a.state, r = s.rules;
  const row = check(await supabase.from('accounts').insert({
    name: a.name, kind: s.kind, starting_balance: s.start,
    ...(r && { profit_target_pct: r.profitTargetPct, daily_loss_pct: r.dailyLossPct, max_drawdown_pct: r.maxDrawdownPct, drawdown_type: r.drawdownType, min_trading_days: r.minDays }),
  }).select('id').single());
  const ses = check(await supabase.from('sessions').insert({
    account_id: row.id, symbol: a.symbol, timeframe: a.timeframe, state: s,
    start_time: new Date(a.startTime).toISOString(), replay_time: new Date(a.replayTime).toISOString(),
  }).select('id').single());
  return { ...a, id: row.id, sessionId: ses.id };
}

let queue = Promise.resolve();
export function saveAccount(a) {
  const run = queue.then(() => writeAccount(a));
  queue = run.catch(() => {});
  return run;
}
async function writeAccount(a) {
  if (!supabase) return ls.set('accounts', ls.get('accounts', []).map((x) => (x.id === a.id ? a : x)));
  const s = a.state, iso = (t) => (t ? new Date(t).toISOString() : null);
  check(await supabase.from('sessions').update({ timeframe: a.timeframe, replay_time: iso(a.replayTime), state: s }).eq('id', a.sessionId));
  check(await supabase.from('accounts').update({ status: s.status }).eq('id', a.id));
  const row = (p) => ({ id: p.id, session_id: a.sessionId, side: p.side, order_type: p.type, lots: p.lots, entry_price: p.entry,
    stop_loss: p.sl, take_profit: p.tp, commission: p.commission, note: p.note || null, opened_at: iso(p.openedAt),
    exit_price: p.exit ?? null, closed_at: iso(p.closedAt), pnl: p.pnl ?? null });
  if (a.resetTrades) { // after "Trade from here": drop every row, then write the kept ones again
    check(await supabase.from('trades').delete().eq('session_id', a.sessionId));
    delete a.resetTrades;
  } else check(await supabase.from('trades').delete().eq('session_id', a.sessionId).is('opened_at', null)); // cancelled orders
  const rows = [...s.closed, ...s.positions, ...s.orders].map(row);
  if (rows.length) check(await supabase.from('trades').upsert(rows));
}

export async function deleteAccount(id) {
  if (!supabase) return ls.set('accounts', ls.get('accounts', []).filter((x) => x.id !== id));
  check(await supabase.from('accounts').delete().eq('id', id));
}

export async function listIndicators() {
  if (!supabase) return ls.get('indicators', []);
  return check(await supabase.from('indicators').select('id,name,code,inputs').order('created_at'));
}
export async function addIndicator(ind) {
  if (!supabase) { const row = { ...ind, id: crypto.randomUUID() }; ls.set('indicators', [...ls.get('indicators', []), row]); return row; }
  return check(await supabase.from('indicators').insert(ind).select('id,name,code,inputs').single());
}
export async function removeIndicator(id) {
  if (!supabase) return ls.set('indicators', ls.get('indicators', []).filter((x) => x.id !== id));
  check(await supabase.from('indicators').delete().eq('id', id));
}

// ---- candle files ----
function idb(mode, fn) {
  return new Promise((ok, no) => {
    const o = indexedDB.open('backtest', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('candles');
    o.onerror = () => no(o.error);
    o.onsuccess = () => {
      const r = fn(o.result.transaction('candles', mode).objectStore('candles'));
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    };
  });
}
const filePath = async (symbol) => `${(await supabase.auth.getUser()).data.user.id}/${symbol}.csv.gz`;
const pipe = (blob, T) => new Response(blob.stream().pipeThrough(new T('gzip')));

export async function saveCandles(symbol, bars) {
  if (!supabase) return idb('readwrite', (s) => s.put(bars, symbol));
  const gz = await pipe(new Blob([toCSV(bars)]), CompressionStream).blob();
  if (gz.size > 50e6) throw new Error('This file is over 50 MB after compression. Import a shorter period.');
  check(await supabase.storage.from('candles').upload(await filePath(symbol), gz, { upsert: true, contentType: 'application/gzip' }));
}
export async function loadCandles(symbol) {
  if (!supabase) return (await idb('readonly', (s) => s.get(symbol))) || null;
  const { data, error } = await supabase.storage.from('candles').download(await filePath(symbol));
  if (error) {
    if (/not found|400|404/i.test(`${error.message} ${error.originalError?.status}`)) return null;
    throw new Error(error.message);
  }
  return parseCSV(await pipe(data, DecompressionStream).text());
}

export const candleCache = {
  get: async (key) => (await idb('readonly', (s) => s.get(key))) || null,
  put: (key, value) => idb('readwrite', (s) => s.put(value, key)),
};
