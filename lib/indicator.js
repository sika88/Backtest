// Runs KLineChart-format indicator scripts that use the `bv` helper library.
import { tfMs, resample } from './data';

export function createRuntime() {
  // ctxData is refreshed by the app before every chart update
  const data = { base: [], cursor: 0, chartMs: 60000, digits: 2, version: 0 };
  const cache = new Map();

  function htfBars(ms) {
    let c = cache.get(ms);
    if (!c || c.base !== data.base || c.cursor > data.cursor) c = { base: data.base, cursor: 0, bars: [] };
    if (c.cursor < data.cursor) {
      const add = resample(data.base, ms, c.cursor, data.cursor);
      const last = c.bars[c.bars.length - 1];
      if (last && add.length && add[0].timestamp === last.timestamp) {
        const a = add.shift();
        c.bars[c.bars.length - 1] = { ...last, high: Math.max(last.high, a.high), low: Math.min(last.low, a.low), close: a.close, volume: last.volume + a.volume };
      }
      for (const b of add) c.bars.push(b);
      c.cursor = data.cursor;
      cache.set(ms, c);
    }
    return c.bars;
  }

  let dataList = [];
  const bv = {
    // fn(bars) on another timeframe, mapped back to chart candles with no look-ahead
    security({ timeframe }, fn) {
      const ms = tfMs(timeframe);
      const htf = htfBars(ms).slice(-6000);
      const out = fn(htf);
      let j = -1;
      return dataList.map((b) => {
        const closeAt = b.timestamp + data.chartMs;
        while (j + 1 < htf.length && htf[j + 1].timestamp + ms <= closeAt) j++;
        return j >= 0 ? out[j] : 0;
      });
    },
    ma(src, len, type) {
      const out = new Array(src.length);
      let prev = src[0];
      for (let i = 0; i < src.length; i++) {
        const k = type === 'EMA' ? 2 / (len + 1) : type === 'RMA' ? 1 / len : null;
        if (k) prev = i ? prev + (src[i] - prev) * k : src[0];
        else { let s = 0, n = Math.min(len, i + 1); for (let q = 0; q < n; q++) s += src[i - q]; prev = s / n; }
        out[i] = prev;
      }
      return out;
    },
    visible: ({ visibleRange }) => ({ from: visibleRange.from, to: visibleRange.to }),
    bounds: ({ bounding }) => ({ left: 0, top: 0, width: bounding.width, right: bounding.width }),
    priceText: (_, v) => Number(v).toFixed(data.digits),
    box({ ctx, xAxis, yAxis }, o) {
      const x1 = xAxis.convertToPixel(o.fromIndex), x2 = xAxis.convertToPixel(o.toIndex);
      const y1 = yAxis.convertToPixel(o.top), y2 = yAxis.convertToPixel(o.bottom);
      const x = Math.min(x1, x2), y = Math.min(y1, y2), w = Math.abs(x2 - x1), h = Math.abs(y2 - y1);
      ctx.save();
      ctx.fillStyle = ctx.strokeStyle = o.color;
      ctx.globalAlpha = o.fillOpacity ?? 0.2; ctx.fillRect(x, y, w, h);
      ctx.globalAlpha = o.borderOpacity ?? 1; if (ctx.globalAlpha && o.borderOpacity !== 0) ctx.strokeRect(x, y, w, h);
      if (o.text) { ctx.globalAlpha = 0.85; ctx.font = '9px sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText(o.text, x + 3, y + 2); }
      ctx.restore();
    },
    line({ ctx, xAxis, yAxis }, o) {
      const y = yAxis.convertToPixel(o.price);
      ctx.save();
      ctx.strokeStyle = o.color; ctx.lineWidth = o.width || 1; ctx.globalAlpha = o.opacity ?? 1; ctx.setLineDash(o.dash || []);
      ctx.beginPath(); ctx.moveTo(xAxis.convertToPixel(o.fromIndex), y); ctx.lineTo(xAxis.convertToPixel(o.toIndex), y); ctx.stroke();
      ctx.restore();
    },
    text(a, o) { draw(a, o, false); },
    label(a, o) { draw(a, o, true); },
  };
  function draw({ ctx, xAxis, yAxis }, o, boxed) {
    const size = o.size || 10, x = xAxis.convertToPixel(o.index) + (o.offsetX || 0), y = yAxis.convertToPixel(o.price) + (o.offsetY || 0);
    ctx.save();
    ctx.globalAlpha = o.opacity ?? 1; ctx.font = `${o.weight || 'normal'} ${size}px sans-serif`;
    ctx.textAlign = o.align || 'left'; ctx.textBaseline = o.baseline || 'alphabetic';
    if (boxed) {
      const w = ctx.measureText(o.text).width;
      const bx = o.align === 'center' ? x - w / 2 : o.align === 'right' ? x - w : x;
      const by = o.baseline === 'bottom' ? y - size : o.baseline === 'middle' ? y - size / 2 : y;
      ctx.fillStyle = o.background; ctx.fillRect(bx - 3, by - 2, w + 6, size + 4);
    }
    ctx.fillStyle = o.color; ctx.fillText(o.text, x, y);
    ctx.restore();
  }

  // Turn a script into a KLineChart template
  function load(code, name, inputs, onError) {
    const t = new Function('bv', code)(bv);
    if (!t || typeof t.calc !== 'function') throw new Error('The script must end with "return { figures, calc, draw }"');
    return {
      name, shortName: name, figures: t.figures || [], extendData: { inputs },
      calc: (list, ind) => {
        dataList = list;
        try { return t.calc(list, ind); }
        catch (e) { onError?.(`${name}: ${e.message}`); return list.map(() => ({})); }
      },
      draw: (args) => {
        try { return t.draw ? t.draw(args) : false; }
        catch (e) { onError?.(`${name}: ${e.message}`); return false; }
      },
    };
  }
  return { data, bv, load };
}
