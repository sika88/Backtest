// Simulation engine. Candle prices are BID; buys fill/close at the ASK (bid + spread).
export const SYMBOLS = {
  XAUUSD: { contract: 100, spread: 0.30, digits: 2, demo: 2650, vol: 0.35 },
  EURUSD: { contract: 100000, spread: 0.00010, digits: 5, demo: 1.08, vol: 0.00008 },
  GBPUSD: { contract: 100000, spread: 0.00014, digits: 5, demo: 1.27, vol: 0.00011 },
};

export function newState({ kind, balance, rules, spread, commission }) {
  return { kind, start: balance, balance, rules: rules || null, spread, commission: commission || 0,
    positions: [], orders: [], closed: [], status: 'active', reason: '', lastPrice: null,
    day: null, dayBase: balance, peak: balance, days: [], maxEquity: balance, maxDD: 0 };
}

const dirOf = (side) => (side === 'buy' ? 1 : -1);
const uid = () => globalThis.crypto.randomUUID();
const pnlAt = (p, exit, contract) => dirOf(p.side) * (exit - p.entry) * p.lots * contract;
const exitPrice = (s, p, bid) => (p.side === 'buy' ? bid : bid + s.spread);
export const equity = (s, bid, contract) =>
  s.balance + s.positions.reduce((a, p) => a + pnlAt(p, exitPrice(s, p, bid), contract) - p.commission, 0);

export function floors(s) {
  if (s.kind !== 'prop') return null;
  const r = s.rules, size = s.start;
  const daily = s.dayBase - size * r.dailyLossPct / 100;
  const max = (r.drawdownType === 'trailing' ? s.peak : s.start) - size * r.maxDrawdownPct / 100;
  return { daily, max, target: size * (1 + r.profitTargetPct / 100) };
}

function checkLevels(side, price, sl, tp) {
  const d = dirOf(side);
  if (sl != null && !(d * (price - sl) > 0)) return `Stop loss must be ${d > 0 ? 'below' : 'above'} the entry price`;
  if (tp != null && !(d * (tp - price) > 0)) return `Take profit must be ${d > 0 ? 'above' : 'below'} the entry price`;
  return null;
}

// Place an order at the current candle close. Returns an error message or null.
export function placeOrder(s, { side, type, lots, price, sl, tp }, bar) {
  if (s.status !== 'active') return `Account already ${s.status}`;
  if (!(lots > 0)) return 'Lot size must be above 0';
  const ask = bar.close + s.spread, market = side === 'buy' ? ask : bar.close;
  const entry = type === 'market' ? market : price;
  if (!(entry > 0)) return 'Enter an order price';
  if (type === 'limit' && !(dirOf(side) * (market - entry) > 0)) return `A ${side} limit must be ${side === 'buy' ? 'below' : 'above'} the current price`;
  if (type === 'stop' && !(dirOf(side) * (entry - market) > 0)) return `A ${side} stop must be ${side === 'buy' ? 'above' : 'below'} the current price`;
  const err = checkLevels(side, entry, sl, tp);
  if (err) return err;
  const o = { id: uid(), side, type, lots, entry, sl: sl ?? null, tp: tp ?? null, commission: s.commission * lots, note: '', placedAt: bar.timestamp, asked: entry };
  if (type === 'market') open(s, o, entry, bar.timestamp);
  else s.orders.push(o);
  return null;
}

function open(s, o, price, time) {
  s.positions.push({ ...o, entry: price, openedAt: time });
  const day = new Date(time).toISOString().slice(0, 10);
  if (!s.days.includes(day)) s.days.push(day);
}

export function close(s, id, price, time, why, contract) {
  const i = s.positions.findIndex((p) => p.id === id);
  if (i < 0) return;
  const p = s.positions.splice(i, 1)[0];
  const pnl = pnlAt(p, price, contract);
  s.balance += pnl - p.commission;
  s.closed.push({ ...p, exit: price, closedAt: time, pnl, why });
}

export function closeMarket(s, id, bar, contract) {
  const p = s.positions.find((x) => x.id === id);
  if (!p || s.status !== 'active') return;
  close(s, id, exitPrice(s, p, bar.close), bar.timestamp, 'manual', contract);
  evaluate(s, bar, contract);
}

function fail(s, reason) { s.status = 'failed'; s.reason = reason; s.orders = []; }

// Balance-based checks after a close or at the end of a candle.
function evaluate(s, bar, contract) {
  const eq = equity(s, bar.close, contract);
  s.maxEquity = Math.max(s.maxEquity, eq);
  s.maxDD = Math.max(s.maxDD, s.maxEquity - eq);
  if (s.kind !== 'prop' || s.status !== 'active') return;
  s.peak = Math.max(s.peak, eq);
  const f = floors(s);
  if (eq <= f.daily || eq <= f.max) {
    for (const p of [...s.positions]) close(s, p.id, exitPrice(s, p, bar.close), bar.timestamp, 'breach', contract);
    fail(s, eq <= f.max ? 'Maximum drawdown breached' : 'Daily loss limit breached');
  } else if (s.balance >= f.target && !s.positions.length && s.days.length >= s.rules.minDays) {
    s.status = 'passed'; s.reason = 'Profit target reached'; s.orders = [];
  }
}

// Advance the simulation by one base candle.
export function step(s, bar, contract) {
  const day = new Date(bar.timestamp).toISOString().slice(0, 10);
  if (day !== s.day) {
    // daily base: higher of balance and equity at the previous close
    const prevEq = s.lastPrice == null ? s.balance : equity(s, s.lastPrice, contract);
    s.day = day; s.dayBase = Math.max(s.balance, prevEq);
  }
  s.lastPrice = bar.close;
  if (s.status !== 'active') return;
  const spr = s.spread;

  // 1. pending orders
  const fresh = new Set();
  for (const o of [...s.orders]) {
    const d = dirOf(o.side), off = o.side === 'buy' ? spr : 0;
    const o1 = bar.open + off, h = bar.high + off, l = bar.low + off;
    const wantsDown = (o.type === 'limit') === (d > 0);
    if (!(wantsDown ? l <= o.entry : h >= o.entry)) continue;
    const price = wantsDown ? Math.min(o.entry, o1) : Math.max(o.entry, o1); // gaps fill at the open
    s.orders = s.orders.filter((x) => x.id !== o.id);
    open(s, o, price, bar.timestamp);
    fresh.add(o.id);
  }

  // 2. stop loss / take profit. If both are inside one candle, the stop is taken first.
  const exits = [];
  for (const p of s.positions) {
    const d = dirOf(p.side), off = p.side === 'sell' ? spr : 0;
    const o = bar.open + off, h = bar.high + off, l = bar.low + off, c = bar.close + off;
    const worst = d > 0 ? l : h, best = d > 0 ? h : l, isNew = fresh.has(p.id);
    const slHit = p.sl != null && d * (worst - p.sl) <= 0;
    // on the fill candle a target only counts if the candle also closed beyond it
    const tpHit = p.tp != null && d * ((isNew ? c : best) - p.tp) >= 0;
    if (slHit) exits.push({ p, why: 'SL', price: !isNew && d * (o - p.sl) < 0 ? o : p.sl, worst: p.sl });
    else if (tpHit) exits.push({ p, why: 'TP', price: !isNew && d * (o - p.tp) > 0 ? o : p.tp, worst });
    else exits.push({ p, why: null, worst });
  }
  // gapped stops are worse than the stop level
  for (const e of exits) if (e.why === 'SL') e.worst = e.price;

  // 3. prop firm limits, checked against worst-case equity inside the candle
  if (s.kind === 'prop' && exits.length) {
    const f = floors(s), floor = Math.max(f.daily, f.max);
    const eqWorst = s.balance + exits.reduce((a, e) => a + pnlAt(e.p, e.worst, contract) - e.p.commission, 0);
    if (eqWorst <= floor) {
      const eqOpen = equity(s, bar.open, contract);
      const k = eqOpen > floor ? (eqOpen - floor) / (eqOpen - eqWorst) : 0;
      for (const e of exits) {
        const from = fresh.has(e.p.id) ? e.p.entry : exitPrice(s, e.p, bar.open);
        close(s, e.p.id, from + k * (e.worst - from), bar.timestamp, 'breach', contract);
      }
      fail(s, f.max >= f.daily ? 'Maximum drawdown breached' : 'Daily loss limit breached');
      return;
    }
  }
  for (const e of exits) if (e.why) close(s, e.p.id, e.price, bar.timestamp, e.why, contract);
  evaluate(s, bar, contract);
}

export function stats(s) {
  const t = s.closed.map((c) => ({ ...c, net: c.pnl - c.commission }));
  const wins = t.filter((x) => x.net > 0), losses = t.filter((x) => x.net < 0);
  const sum = (a) => a.reduce((n, x) => n + x.net, 0);
  const rr = t.filter((x) => x.sl != null).map((x) => dirOf(x.side) * (x.exit - x.entry) / Math.abs(x.entry - x.sl)).filter(Number.isFinite);
  return { trades: t.length, winRate: t.length ? wins.length / t.length * 100 : 0, net: sum(t),
    profitFactor: losses.length ? sum(wins) / -sum(losses) : null,
    avgR: rr.length ? rr.reduce((a, b) => a + b, 0) / rr.length : null, maxDD: s.maxDD };
}

// Take the account back to the close of bars[cursor - 1]: later trades are removed,
// trades that closed later are open again, and orders that filled later are pending again.
export function rewind(s, bars, cursor, contract) {
  const T = bars[cursor - 1].timestamp;
  const all = [...s.closed, ...s.positions];
  const closed = [], positions = [], orders = s.orders.filter((o) => (o.placedAt ?? 0) <= T);
  let removed = s.orders.length - orders.length, undone = 0;
  for (const t of all) {
    const { exit, closedAt, pnl, why, ...open } = t;
    if (t.openedAt <= T) {
      if (closedAt != null && closedAt <= T) closed.push(t);
      else { positions.push(open); if (closedAt != null) undone++; }
    } else if (t.type !== 'market' && t.placedAt <= T) {
      const { openedAt, ...order } = open;
      orders.push({ ...order, entry: t.asked }); undone++;
    } else removed++;
  }
  if (!removed && !undone && s.status !== 'active') return { removed, undone }; // nothing after this point changes the result
  closed.sort((a, b) => a.closedAt - b.closedAt);
  const kept = [...closed, ...positions];
  Object.assign(s, {
    closed, positions, orders, status: 'active', reason: '',
    days: [...new Set(kept.map((t) => new Date(t.openedAt).toISOString().slice(0, 10)))].sort(),
  });
  // replay the equity curve to rebuild the daily base, peak and drawdown
  let balance = s.start, peak = s.start, maxEquity = s.start, maxDD = 0, dayBase = s.start, prevEq = s.start, day = null, done = 0;
  const first = kept.length ? Math.min(...kept.map((t) => t.openedAt)) : Infinity;
  let i = bars.findIndex((b) => b.timestamp >= first);
  if (i < 0 || i >= cursor) i = cursor - 1;
  for (; i < cursor; i++) {
    const b = bars[i], d = new Date(b.timestamp).toISOString().slice(0, 10);
    if (d !== day) { day = d; dayBase = Math.max(balance, prevEq); }
    while (done < closed.length && closed[done].closedAt <= b.timestamp) { balance += closed[done].pnl - closed[done].commission; done++; }
    const floating = kept.filter((t) => t.openedAt <= b.timestamp && !(t.closedAt <= b.timestamp))
      .reduce((a, t) => a + pnlAt(t, exitPrice(s, t, b.close), contract) - t.commission, 0);
    prevEq = balance + floating;
    peak = Math.max(peak, prevEq); maxEquity = Math.max(maxEquity, prevEq); maxDD = Math.max(maxDD, maxEquity - prevEq);
  }
  Object.assign(s, { balance, peak, maxEquity, maxDD, day, dayBase, lastPrice: bars[cursor - 1].close });
  return { removed, undone };
}

// Turn a drawn projection (entry, stop, target) into an order sized by the money at risk.
export function planOrder({ entry, stop, target }, { bid, spread, contract, risk }) {
  if (entry === stop) return { error: 'Stop and entry cannot be the same price' };
  const side = stop < entry ? 'buy' : 'sell', d = dirOf(side);
  if (!(d * (target - entry) > 0)) return { error: 'Target and stop must be on opposite sides of the entry' };
  const market = side === 'buy' ? bid + spread : bid;
  // an entry drawn (almost) on the current price is a market order
  const near = Math.abs(entry - market) <= Math.max(spread, Math.abs(entry - stop) * 0.1);
  const type = near ? 'market' : d * (market - entry) > 0 ? 'limit' : 'stop';
  const price = type === 'market' ? market : entry;
  const distance = d * (price - stop);
  if (!(distance > 0)) return { error: 'The current price is already past your stop' };
  if (!(d * (target - price) > 0)) return { error: 'The current price is already past your target' };
  const lots = Math.floor(risk / (distance * contract) * 100 + 1e-6) / 100;
  if (!(lots >= 0.01)) return { error: 'Your risk amount is too small for this stop, even at 0.01 lots' };
  return { side, type, price, sl: stop, tp: target, lots, rr: Math.abs(target - price) / distance,
    loss: lots * distance * contract, gain: lots * Math.abs(target - price) * contract };
}
