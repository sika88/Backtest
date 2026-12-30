import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newState, placeOrder, step, closeMarket, equity, planOrder } from '../lib/engine.js';
import { resample, parseCSV, demoBars } from '../lib/data.js';

const bar = (i, open, high, low, close) => ({ timestamp: Date.UTC(2026, 0, 5) + i * 60000, open, high, low, close });
const C = 100;
const personal = () => newState({ kind: 'personal', balance: 10000, spread: 0.5, commission: 0 });
const prop = (o = {}) => newState({ kind: 'prop', balance: 10000, spread: 0, rules: { profitTargetPct: 8, dailyLossPct: 5, maxDrawdownPct: 10, drawdownType: 'static', minDays: 1, ...o } });
const at = (s, order, b) => assert.equal(placeOrder(s, order, b), null);
const b0 = bar(0, 100, 100, 100, 100);

test('market buy pays the spread and hits TP', () => {
  const s = personal();
  at(s, { side: 'buy', type: 'market', lots: 1, sl: 90, tp: 110 }, b0);
  assert.equal(s.positions[0].entry, 100.5);
  step(s, bar(1, 100, 111, 99, 105), C);
  assert.equal(s.closed[0].why, 'TP');
  assert.equal(s.balance, 10950);
});
test('stop is taken first when a candle touches both', () => {
  const s = personal();
  at(s, { side: 'buy', type: 'market', lots: 1, sl: 95, tp: 105 }, b0);
  step(s, bar(1, 100, 110, 90, 100), C);
  assert.equal(s.closed[0].why, 'SL');
});
test('sell stop loss triggers on the ask and gaps fill worse', () => {
  const s = personal();
  at(s, { side: 'sell', type: 'market', lots: 1, sl: 103 }, b0);
  step(s, bar(1, 108, 109, 107, 108), C);
  assert.equal(s.closed[0].exit, 108.5);
});
test('pending limit fills, and wrong-side levels are rejected', () => {
  const s = personal();
  assert.match(placeOrder(s, { side: 'buy', type: 'limit', lots: 1, price: 105 }, b0), /below/);
  assert.match(placeOrder(s, { side: 'buy', type: 'market', lots: 1, sl: 120 }, b0), /below/);
  at(s, { side: 'buy', type: 'limit', lots: 1, price: 98, tp: 104 }, b0);
  step(s, bar(1, 100, 105, 97, 99), C); // high came before the fill: TP must not count
  assert.equal(s.positions.length, 1);
  step(s, bar(2, 99, 104.5, 99, 104), C);
  assert.equal(s.closed[0].why, 'TP');
});
test('prop: daily loss breach liquidates at the floor', () => {
  const s = prop();
  at(s, { side: 'buy', type: 'market', lots: 1 }, b0);
  step(s, bar(1, 100, 100, 90, 99), C);
  assert.equal(s.status, 'failed');
  assert.match(s.reason, /Daily/);
  assert.equal(Math.round(s.balance), 9500);
});
test('prop: a stop loss inside the limit does not breach', () => {
  const s = prop();
  at(s, { side: 'buy', type: 'market', lots: 1, sl: 97 }, b0);
  step(s, bar(1, 100, 100, 80, 85), C);
  assert.equal(s.status, 'active');
  assert.equal(s.balance, 9700);
});
test('prop: trailing drawdown follows the peak', () => {
  const s = prop({ drawdownType: 'trailing', dailyLossPct: 50, profitTargetPct: 50 });
  at(s, { side: 'buy', type: 'market', lots: 1 }, b0);
  step(s, bar(1, 100, 106, 100, 106), C); // equity 10600, floor 9600
  step(s, bar(2, 106, 106, 95, 100), C);
  assert.match(s.reason, /drawdown/);
  assert.equal(Math.round(s.balance), 9600);
});
test('prop: passes at the target after a manual close', () => {
  const s = prop();
  at(s, { side: 'buy', type: 'market', lots: 1 }, b0);
  step(s, bar(1, 100, 110, 100, 109), C);
  closeMarket(s, s.positions[0].id, bar(1, 100, 110, 100, 109), C);
  assert.equal(s.status, 'passed');
  assert.equal(equity(s, 50, C), 10900);
});
test('CSV formats and resampling', () => {
  const rows = Array.from({ length: 120 }, (_, i) => `2026.01.05\t${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00\t1\t2\t0.5\t1.5\t9`);
  const mt5 = parseCSV(['<DATE>\t<TIME>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\t<TICKVOL>', ...rows].join('\n'), 2);
  assert.equal(mt5[0].timestamp, Date.UTC(2026, 0, 4, 22));
  assert.equal(resample(mt5, 36e5).length, 2);
  const d = demoBars('EURUSD', 3);
  assert.equal(parseCSV('timestamp,open,high,low,close,volume\n' + d.map((b) => Object.values({ t: b.timestamp, o: b.open, h: b.high, l: b.low, c: b.close, v: b.volume }).join()).join('\n')).length, d.length);
});

test('projection picks market, limit or stop and sizes by risk', () => {
  const ctx = { bid: 100, spread: 0.3, contract: 100, risk: 100 };
  const p = (entry, stop, target) => planOrder({ entry, stop, target }, ctx);
  assert.equal(p(98, 96, 104).type, 'limit');
  assert.equal(p(98, 96, 104).lots, 0.5);
  assert.equal(p(103, 101, 107).type, 'stop');
  assert.equal(p(100.3, 98.3, 104).type, 'market');
  assert.equal(p(102, 104, 96).side, 'sell');
  assert.equal(p(102, 104, 96).type, 'limit');
  assert.equal(p(97, 99, 90).type, 'stop');
  assert.match(p(98, 96, 97).error, /opposite/);
  assert.match(planOrder({ entry: 98, stop: 1, target: 200 }, { ...ctx, risk: 50 }).error, /too small/);
  const s = personal(), o = p(98, 96, 104);
  assert.equal(placeOrder(s, o, b0), null);
  assert.equal(s.orders[0].lots, 0.5);
});
