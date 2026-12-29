import { SYMBOLS } from './engine.js';

export const TF = { '1m': 1, '5m': 5, '15m': 15, '30m': 30, '1H': 60, '4H': 240, '1D': 1440 };

// '240', '5', '1D', '1W' (indicator style) or '15m', '4H' (chart style) -> milliseconds
export function tfMs(t) {
  if (TF[t]) return TF[t] * 60000;
  const m = /^(\d+)([mhHdDwWM]?)$/.exec(String(t));
  if (!m) return 60000;
  const unit = { '': 1, m: 1, h: 60, H: 60, d: 1440, D: 1440, w: 10080, W: 10080, M: 43200 }[m[2]];
  return +m[1] * unit * 60000;
}
export const bucketStart = (ts, ms) => {
  const off = ms === 7 * 864e5 ? 4 * 864e5 : 0; // weeks start Monday
  return Math.floor((ts - off) / ms) * ms + off;
};

export function resample(bars, ms, from = 0, to = bars.length) {
  const out = [];
  let cur = null;
  for (let i = from; i < to; i++) {
    const b = bars[i], t = bucketStart(b.timestamp, ms);
    if (!cur || cur.timestamp !== t) {
      cur = { timestamp: t, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume || 0 };
      out.push(cur);
    } else {
      if (b.high > cur.high) cur.high = b.high;
      if (b.low < cur.low) cur.low = b.low;
      cur.close = b.close; cur.volume += b.volume || 0;
    }
  }
  return out;
}

// Accepts MT5 exports, dukascopy-node CSV (epoch ms) and "date,open,high,low,close[,volume]".
export function parseCSV(text, utcOffsetHours = 0) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) throw new Error('The file is empty');
  const sep = lines[0].includes('\t') ? '\t' : lines[0].includes(';') ? ';' : ',';
  const head = lines[0].toLowerCase().replace(/[<>"]/g, '').split(sep).map((x) => x.trim());
  const hasHead = head.some((h) => ['open', 'o'].includes(h));
  let splitTime = false, ci = [1, 2, 3, 4, 5];
  if (hasHead) {
    splitTime = head.includes('date') && head.includes('time');
    ci = ['open', 'high', 'low', 'close'].map((k) => head.indexOf(k));
    if (ci.includes(-1)) throw new Error('Columns open, high, low and close are required');
    const v = ['tickvol', 'volume', 'vol'].map((k) => head.indexOf(k)).find((i) => i >= 0);
    ci.push(v ?? -1);
  }
  const bars = [];
  for (let n = hasHead ? 1 : 0; n < lines.length; n++) {
    const c = lines[n].replace(/"/g, '').split(sep);
    let t = c[0].trim();
    if (splitTime) t = `${c[0]} ${c[1]}`;
    let ts;
    if (/^\d{10,13}$/.test(t)) ts = +t * (t.length === 10 ? 1000 : 1);
    else {
      const m = /^(\d{4})[.\-/](\d\d)[.\-/](\d\d)(?:[ T](\d\d):(\d\d)(?::(\d\d))?)?/.exec(t);
      if (!m) continue;
      ts = Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)) - utcOffsetHours * 36e5;
    }
    const [o, h, l, cl] = ci.slice(0, 4).map((i) => parseFloat(c[i]));
    if (![o, h, l, cl].every(Number.isFinite)) continue;
    bars.push({ timestamp: ts, open: o, high: h, low: l, close: cl, volume: parseFloat(c[ci[4]]) || 0 });
  }
  if (bars.length < 100) throw new Error('Could not read at least 100 candles from this file');
  bars.sort((a, b) => a.timestamp - b.timestamp);
  return bars.filter((b, i) => !i || b.timestamp !== bars[i - 1].timestamp);
}

export const toCSV = (bars) => 'timestamp,open,high,low,close,volume\n' +
  bars.map((b) => `${b.timestamp},${b.open},${b.high},${b.low},${b.close},${b.volume}`).join('\n');

// RANDOM practice data (not real market prices), repeatable per symbol.
export function demoBars(symbol, days = 150, origin = Date.UTC(2026, 0, 5)) {
  const { demo, vol, digits } = SYMBOLS[symbol];
  let seed = [...symbol].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const out = [];
  let px = demo, drift = 0;
  const start = origin, r = (x) => +x.toFixed(digits);
  for (let i = 0; i < days * 1440; i++) {
    const ts = start + i * 60000, wd = new Date(ts).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    if (rnd() < 0.004) drift = (rnd() - 0.5) * 0.35 * vol;
    const o = px, c = o + drift + (rnd() - 0.5) * 2 * vol + (demo - o) * 0.00002;
    out.push({ timestamp: ts, open: r(o), close: r(c), high: r(Math.max(o, c) + rnd() * vol), low: r(Math.min(o, c) - rnd() * vol), volume: 1 + Math.floor(rnd() * 100) });
    px = c;
  }
  return out;
}
