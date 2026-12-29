// Downloads real candles from Twelve Data's official API with the user's own key.
export const INTERVALS = {
  '5min': { ms: 5 * 60000, back: 120, forward: 90, label: '5-minute (4 months history)' },
  '1min': { ms: 60000, back: 30, forward: 15, label: '1-minute (1 month history)' },
};
const PAIRS = { XAUUSD: 'XAU/USD', EURUSD: 'EUR/USD', GBPUSD: 'GBP/USD' };
const DAY = 864e5;
const stamp = (t) => new Date(t).toISOString().slice(0, 19).replace('T', ' ');
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function fetchWindow(symbol, interval, from, to, key, onStatus) {
  const q = new URLSearchParams({ symbol: PAIRS[symbol], interval, start_date: stamp(from), end_date: stamp(to), timezone: 'UTC', order: 'asc', outputsize: '5000', apikey: key });
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`https://api.twelvedata.com/time_series?${q}`);
    const json = await res.json();
    if (json.status !== 'error') {
      return (json.values || []).map((v) => ({
        timestamp: Date.parse(v.datetime.replace(' ', 'T') + 'Z'),
        open: +v.open, high: +v.high, low: +v.low, close: +v.close, volume: +v.volume || 0,
      }));
    }
    if (/no data is available/i.test(json.message)) return [];
    // free plan: 8 requests a minute
    if (json.code === 429 && attempt < 2 && !/day/i.test(json.message)) {
      onStatus('Twelve Data allows 8 downloads a minute. Waiting one minute…');
      await sleep(61000);
      continue;
    }
    throw new Error(`Twelve Data: ${json.message}`);
  }
}

// cache: { get(key), put(key, value) }
export async function downloadHistory({ symbol, interval, start, until, key, cache, onStatus = () => {}, now = Date.now() }) {
  const { ms, back, forward } = INTERVALS[interval];
  const size = 4999 * ms; // fixed windows, never more than 5000 candles each
  const first = Math.floor((start - back * DAY) / size);
  const last = Math.floor(Math.min(now, Math.max(start, until ?? start) + forward * DAY) / size);
  const bars = [];
  for (let w = first; w <= last; w++) {
    onStatus(`Downloading ${symbol} prices: part ${w - first + 1} of ${last - first + 1}…`);
    const id = `td:${symbol}:${interval}:${w}`;
    let part = await cache.get(id).catch(() => null);
    if (!part) {
      part = await fetchWindow(symbol, interval, w * size, (w + 1) * size - 1000, key, onStatus);
      if ((w + 1) * size < now - DAY && part.length) await cache.put(id, part).catch(() => {});
    }
    for (const b of part) if (!bars.length || b.timestamp > bars[bars.length - 1].timestamp) bars.push(b);
  }
  return bars;
}
