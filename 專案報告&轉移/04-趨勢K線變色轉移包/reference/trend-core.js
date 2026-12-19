// 趨勢 K 線變色：參考實作（JavaScript，純函式，不碰網路／畫面／儲存）。
// 除了下面標「轉移包補上」的兩個小函式，其餘都是從正式程式逐字抽出，沒有改寫。
// 規格說明見《04-趨勢K線變色轉移方法.md》；這個檔案是「有疑問時以它為準」的對照版本。
'use strict';

function tcFin(v) { return typeof v === 'number' && isFinite(v); }

function tcFallbackTz(sym) {
    const s = String(sym || '').toUpperCase();
    if (/\.(TW|TWO)$/.test(s)) return 'Asia/Taipei';
    if (/\.HK$/.test(s)) return 'Asia/Hong_Kong';
    if (/-USD$/.test(s)) return 'UTC';
    return 'America/New_York';
}

function tcParseYahooChart(json, symbolHint) {
    let tz = tcFallbackTz(symbolHint);
    try {
        const r = json.chart.result[0];
        tz = (r.meta && r.meta.exchangeTimezoneName) || tcFallbackTz((r.meta && r.meta.symbol) || symbolHint);
        const ts = r.timestamp, q = r.indicators.quote[0];
        if (!Array.isArray(ts) || !q) return { bars: [], tz };
        // v15.996：除息調整。原版（TradingView 的 Trend on candles）是算在除息調整後的價格上，
        // 所以四個價都乘上 adjclose／close。沒有 adjclose（指數、加密、舊來源）時比例是 1，等於不調整。
        const adj = r.indicators.adjclose && r.indicators.adjclose[0] && r.indicators.adjclose[0].adjclose;
        const ratio = new Map();
        const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
        const byTime = new Map();
        for (let i = 0; i < ts.length; i++) {
            const o = q.open && q.open[i], h = q.high && q.high[i], l = q.low && q.low[i], c = q.close && q.close[i];
            if (!tcFin(ts[i]) || !tcFin(o) || !tcFin(h) || !tcFin(l) || !tcFin(c)) continue;
            if (!(o > 0 && h > 0 && l > 0 && c > 0)) continue;
            const p = {};
            fmt.formatToParts(new Date(ts[i] * 1000)).forEach(x => { p[x.type] = x.value; });
            const time = p.year + '-' + p.month + '-' + p.day;
            byTime.set(time, { time, open: o, high: h, low: l, close: c });
            const k = Array.isArray(adj) ? adj[i] / c : NaN;
            ratio.set(time, (k > 0 && k <= 1.0001) ? Math.min(k, 1) : null);   // 比例只會 ≤ 1；不合理的值當成缺資料
        }
        const bars = Array.from(byTime.values()).sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
        // 某一根缺比例時沿用它之後最近一根的比例（最新一根通常還沒有 adjclose，比例 1）；整段不可混用兩種價格
        let next = 1;
        for (let i = bars.length - 1; i >= 0; i--) {
            const b = bars[i], k0 = ratio.get(b.time), k = k0 == null ? next : k0;
            next = k;
            if (k !== 1) { b.open *= k; b.high *= k; b.low *= k; b.close *= k; }
        }
        let firstTrade;
        const ft = r.meta && r.meta.firstTradeDate;
        if (tcFin(ft)) {
            const p = {};
            fmt.formatToParts(new Date(ft * 1000)).forEach(x => { p[x.type] = x.value; });
            firstTrade = p.year + '-' + p.month + '-' + p.day;
        }
        return { bars, tz, firstTrade };
    } catch (e) {
        return { bars: [], tz };
    }
}

function tcParseYahooIntraday(json, symbolHint) {
    const hint = typeof symbolHint === 'string' ? symbolHint : '';
    let tz = tcFallbackTz(hint);
    try {
        const r = json.chart.result[0];
        const metaTz = r.meta && typeof r.meta.exchangeTimezoneName === 'string' ? r.meta.exchangeTimezoneName : '';
        const metaSym = r.meta && typeof r.meta.symbol === 'string' ? r.meta.symbol : '';
        tz = metaTz || tcFallbackTz(metaSym || hint);
        const ts = r.timestamp, q = r.indicators.quote[0];
        if (!Array.isArray(ts) || !q) return { bars: [], tz };
        const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
        const byTime = new Map();
        for (let i = 0; i < ts.length; i++) {
            const t = ts[i];
            const o = q.open && q.open[i], h = q.high && q.high[i], l = q.low && q.low[i], c = q.close && q.close[i];
            if (!tcFin(t) || !tcFin(o) || !tcFin(h) || !tcFin(l) || !tcFin(c)) continue;
            if (!(o > 0 && h > 0 && l > 0 && c > 0)) continue;
            const dt = new Date(t * 1000);
            if (!tcFin(dt.getTime())) continue;
            const p = {};
            fmt.formatToParts(dt).forEach(x => { p[x.type] = x.value; });
            const time = p.year + '-' + p.month + '-' + p.day;
            const cur = byTime.get(time);
            if (!cur) {
                byTime.set(time, { time, open: o, high: h, low: l, close: c, firstTs: t, lastTs: t });
            } else {
                if (t < cur.firstTs) { cur.firstTs = t; cur.open = o; }
                if (t >= cur.lastTs) { cur.lastTs = t; cur.close = c; }
                if (h > cur.high) cur.high = h;
                if (l < cur.low) cur.low = l;
            }
        }
        const bars = Array.from(byTime.values())
            .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0))
            .map(b => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close }));
        return { bars, tz };
    } catch (e) {
        return { bars: [], tz };
    }
}

function tcYahooLastDate(json, symbolHint) {
    try {
        const r = json.chart.result[0];
        const ts = r.timestamp;
        if (!Array.isArray(ts)) return null;
        let last = null;
        for (let i = ts.length - 1; i >= 0; i--) { if (tcFin(ts[i])) { last = ts[i]; break; } }
        if (last === null) return null;
        const tz = (r.meta && r.meta.exchangeTimezoneName) || tcFallbackTz((r.meta && r.meta.symbol) || symbolHint);
        const p = {};
        new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(last * 1000)).forEach(x => { p[x.type] = x.value; });
        return p.year + '-' + p.month + '-' + p.day;
    } catch (e) {
        return null;
    }
}

function tcMergeBars(base, ...fills) {
    const out = [];
    const seen = new Set();
    let baseLast = null;
    if (Array.isArray(base)) {
        for (let i = 0; i < base.length; i++) {
            const b = base[i];
            if (!b || typeof b.time !== 'string' || !b.time) continue;
            out.push(Object.assign({}, b));
            seen.add(b.time);
            if (baseLast === null || b.time > baseLast) baseLast = b.time;
        }
    }
    for (let f = 0; f < fills.length; f++) {
        const list = fills[f];
        if (!Array.isArray(list)) continue;
        for (let i = 0; i < list.length; i++) {
            const b = list[i];
            if (!b || typeof b.time !== 'string' || !b.time) continue;
            if (baseLast !== null && b.time <= baseLast) continue;
            if (seen.has(b.time)) continue;
            seen.add(b.time);
            out.push(Object.assign({}, b));
        }
    }
    return out.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
}

function tcSMA(values, n) {
    const out = new Array(values.length).fill(null);
    for (let i = n - 1; i < values.length; i++) {
        let sum = 0, ok = true;
        for (let k = i - n + 1; k <= i; k++) {
            if (!tcFin(values[k])) { ok = false; break; }
            sum += values[k];
        }
        if (ok) out[i] = sum / n;
    }
    return out;
}

function tcEMA(values, n) {
    const out = new Array(values.length).fill(null);
    const alpha = 2 / (n + 1);
    let s = -1;
    for (let i = n - 1; i < values.length && s < 0; i++) {
        let ok = true;
        for (let k = i - n + 1; k <= i; k++) if (!tcFin(values[k])) { ok = false; break; }
        if (ok) s = i;
    }
    if (s < 0) return out;
    let sum = 0;
    for (let k = s - n + 1; k <= s; k++) sum += values[k];
    out[s] = sum / n;
    for (let i = s + 1; i < values.length; i++) {
        if (tcFin(values[i]) && out[i - 1] !== null) out[i] = alpha * values[i] + (1 - alpha) * out[i - 1];
    }
    return out;
}

function tcTrueRange(bars) {
    return bars.map((b, i) => {
        if (i === 0) return b.high - b.low;
        const pc = bars[i - 1].close;
        return Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
    });
}

function tcWeekKey(time) {
    const d = new Date(time + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d.toISOString().slice(0, 10);
}

function tcAggregateWeekly(daily) {
    const out = [];
    let key = null, w = null;
    daily.forEach(b => {
        const k = tcWeekKey(b.time);
        if (k !== key) {
            key = k;
            w = { time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, lastTime: b.time };
            out.push(w);
        } else {
            w.high = Math.max(w.high, b.high);
            w.low = Math.min(w.low, b.low);
            w.close = b.close;
            w.lastTime = b.time;
        }
    });
    return out;
}

function tcTrendStatesM(c) {
    const sg = Math.sign;
    const e12 = tcEMA(c, 12), e20 = tcEMA(c, 20), e26 = tcEMA(c, 26), e60 = tcEMA(c, 60), s20 = tcSMA(c, 20), s60 = tcSMA(c, 60);
    const dif = c.map((_, i) => (e12[i] === null || e26[i] === null) ? null : e12[i] - e26[i]);
    const sig = tcEMA(dif, 9);   // 訊號線：DIF 的 9 期 EMA（第 34 根起有值）
    const color = v => v > 1 ? 'G' : v < -1 ? 'B' : 'Y';
    return c.map((x, i) => {
        if (i < 19) return null;
        const position = sg(x - e20[i]) + sg(x - s20[i]);
        if (i === 19) return color(position);
        const project = n => { let sum = 0; for (let k = i - n; k <= i - n + 4; k++) sum += c[k]; return sg(x - sum / 5); };
        const fast = position + sg(x - c[i - 20]) + project(20);
        if (i < 60) return color(fast);
        const a = sg(e20[i] - e60[i]), b = sg(s20[i] - s60[i]);
        const slow = (a === b && a === project(60)) ? 2 * a : 0;
        const momentum = 2 * (sg(dif[i]) + sg(dif[i] - sig[i]));
        return color(fast + momentum + slow);
    });
}

// 轉移包補上：正式程式的 tcTrendStates 還保留幾個舊規則可切換，這裡只留現行的規則 M。
function tcTrendStates(bars, rule) {
    return tcTrendStatesM(bars.map(b => b.close));
}

function tcLastChange(states, times) {
    const last = states.length - 1;
    if (last < 0 || states[last] === null) return { insufficient: true };
    const cur = states[last];
    let j = last;
    while (j >= 0 && states[j] === cur) j--;
    const prev = (j >= 0 && states[j] !== null) ? states[j] : null;
    return { insufficient: false, cur, prev, barsAgo: last - (j + 1), since: times[j + 1] };
}

function tcDeductionIdx(length, N) {
    const i = length - 1 - N;
    return i >= 0 ? i : null;
}

function tcPriceDeduction(closes, N) {
    return closes.map((c, i) => (i < N || closes[i - N] <= 0) ? null : (c / closes[i - N] - 1) * 100);
}

function tcBuildModel(daily, tf, rule, opts) {
    const bars = tf === 'W' ? tcAggregateWeekly(daily) : daily;
    const c = bars.map(b => b.close);
    const times = bars.map(b => b.time);
    const states = tcTrendStates(bars, rule);
    const tr = tcTrueRange(bars);
    const bd = tr.map((t, i) => t / c[i] * 100);
    const dk20 = tcPriceDeduction(c, 20), dk60 = tcPriceDeduction(c, 60), dk120 = tcPriceDeduction(c, 120);
    const dots = [];
    [20, 60, 120].forEach(n => {
        const index = tcDeductionIdx(bars.length, n);
        if (index !== null) dots.push({ n, index, time: bars[index].time, low: bars[index].low });
    });
    const n = bars.length;
    const model = {
        tf, rule, bars, times, states,
        ema20: tcEMA(c, 20), sma20: tcSMA(c, 20), ema60: tcEMA(c, 60), sma60: tcSMA(c, 60),
        ema120: tcEMA(c, 120), sma120: tcSMA(c, 120),
        dots, bd, atrx: tcEMA(bd, 10), dk20, dk60, dk120,
        risk: c.map((_, i) => (dk20[i] !== null && dk60[i] !== null && dk120[i] !== null) ? dk20[i] + dk60[i] + dk120[i] : null),
        change: tcLastChange(states, times),
        lastTime: n ? (tf === 'W' ? bars[n - 1].lastTime : bars[n - 1].time) : null,
        hidden: 0, total: n
    };
    // 顏色等一律用完整資料算好，再把最前面的暖機段從輸出切掉（hideFirst）
    let h = Math.max(0, (opts && opts.hideFirst) | 0);
    if (!(h > 0 && n - h >= 100)) h = 0;
    if (h > 0) {
        ['bars', 'times', 'states', 'ema20', 'sma20', 'ema60', 'sma60', 'ema120', 'sma120', 'bd', 'atrx', 'dk20', 'dk60', 'dk120', 'risk'].forEach(k => { model[k] = model[k].slice(h); });
        model.dots = model.dots.map(d => Object.assign({}, d, { index: d.index - h })).filter(d => d.index >= 0);
        model.hidden = h;
    }
    return model;
}

function tcSummary(daily, rule) {
    const wk = tcAggregateWeekly(daily);
    const d = tcLastChange(tcTrendStates(daily, rule), daily.map(b => b.time));
    const w = tcLastChange(tcTrendStates(wk, rule), wk.map(b => b.time));
    return {
        D: Object.assign({}, d, { bars: daily.length }),
        W: Object.assign({}, w, { bars: wk.length }),
        lastTime: daily.length ? daily[daily.length - 1].time : null
    };
}

function tcSignal(states, times, upto) {
    if (!Array.isArray(states) || !(upto >= 0) || upto >= states.length || states[upto] === null || states[upto] === undefined) return { insufficient: true };
    const cur = states[upto];
    let j = upto;
    while (j >= 0 && states[j] === cur) j--;
    const out = { insufficient: false, cur, prev: null, prev2: null, since: times[j + 1], barsAgo: upto - (j + 1), prevSince: null, prevBars: 0 };
    if (j < 0 || states[j] === null || states[j] === undefined) return out;
    const prev = states[j];
    let k = j;
    while (k >= 0 && states[k] === prev) k--;
    out.prev = prev;
    out.prevSince = times[k + 1];
    out.prevBars = j - k;
    out.prev2 = (k >= 0 && states[k] !== null && states[k] !== undefined) ? states[k] : null;
    return out;
}

function tcSignals(daily, rule, opts) {
    const o = opts || {};
    const list = Array.isArray(daily) ? daily : [];
    const counted = (o.dropLastDaily && list.length) ? list.slice(0, list.length - 1) : list;
    const D = tcSignal(tcTrendStates(counted, rule), counted.map(b => b.time), counted.length - 1);
    const wk = tcAggregateWeekly(counted);
    const W = tcSignal(tcTrendStates(wk, rule), wk.map(b => b.time), wk.length - 1 - (o.weekDone ? 0 : 1));
    return { D, W };
}

// 轉移包補上：正式程式把這段寫在抓資料的函式裡（不是純函式），這裡獨立出來。
// 資料是否「從上市第一天開始」：有上市日，而且第一根 K 線在上市日之後 7 天內。
function tcIsListed(firstTrade, bars) {
    return !!(firstTrade && bars.length > 0 && (Date.parse(bars[0].time + 'T00:00:00Z') - Date.parse(firstTrade + 'T00:00:00Z')) / 86400000 <= 7);
}
const TREND_HIDE_WARMUP = 240;   // 資料被截斷時，圖上隱藏最前面幾根（日線、週線相同）

module.exports = { tcFin, tcFallbackTz, tcParseYahooChart, tcParseYahooIntraday, tcYahooLastDate, tcMergeBars, tcSMA, tcEMA, tcTrueRange, tcWeekKey, tcAggregateWeekly, tcTrendStatesM, tcLastChange, tcDeductionIdx, tcPriceDeduction, tcBuildModel, tcSummary, tcSignal, tcSignals, tcTrendStates, tcIsListed, TREND_HIDE_WARMUP };
