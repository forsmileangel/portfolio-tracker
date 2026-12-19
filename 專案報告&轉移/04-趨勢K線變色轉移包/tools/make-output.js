// 用參考實作把 fixtures 算成「標準答案格式」的輸出檔。
// 用法：node tools/make-output.js <輸出資料夾>
// 兩個用途：(1) 確認轉移包本身沒壞：輸出後用 compare.js 對 golden，應該全部相同。
//          (2) 當成範本：你的實作只要產出同樣格式的檔案，就能用 compare.js 對答案。
'use strict';
const fs = require('fs'), path = require('path');
const R = require('../reference/trend-core.js');
const OUT = process.argv[2];
if (!OUT) { console.error('用法：node tools/make-output.js <輸出資料夾>'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const FIX = path.join(__dirname, '..', 'fixtures');
// 檔名 → 解析時當作後備用的代號（只在回應裡沒有時區資訊時才會用到）
const HINTS = { 'EDGE-short': 'EDGE-SHORT', 'EDGE-dirty': 'EDGE-DIRTY', 'EDGE-flat': 'EDGE-FLAT' };
const num = x => (x === null || x === undefined) ? '' : (Number.isInteger(x) ? String(x) : String(Number(x.toPrecision(12))));
const sg = Math.sign;

function detailRows(bars) {
    const c = bars.map(x => x.close);
    const e12 = R.tcEMA(c, 12), e26 = R.tcEMA(c, 26), e20 = R.tcEMA(c, 20), e60 = R.tcEMA(c, 60), e120 = R.tcEMA(c, 120);
    const s20 = R.tcSMA(c, 20), s60 = R.tcSMA(c, 60), s120 = R.tcSMA(c, 120);
    const dif = c.map((_, i) => (e12[i] === null || e26[i] === null) ? null : e12[i] - e26[i]);
    const sig = R.tcEMA(dif, 9);
    const tr = R.tcTrueRange(bars), bd = tr.map((t, i) => t / c[i] * 100), atrx = R.tcEMA(bd, 10);
    const dk20 = R.tcPriceDeduction(c, 20), dk60 = R.tcPriceDeduction(c, 60), dk120 = R.tcPriceDeduction(c, 120);
    return bars.map((bar, i) => {
        const x = c[i];
        const avg5 = N => { let s = 0; for (let k = i - N; k <= i - N + 4; k++) s += c[k]; return s / 5; };
        let v1 = null, v2 = null, v3 = null, v4 = null, F = null, M = null, L = null, S = null, a20 = null, a60 = null;
        if (i >= 19) { v1 = sg(x - e20[i]); v2 = sg(x - s20[i]); S = v1 + v2; }
        if (i >= 20) { a20 = avg5(20); v3 = sg(x - c[i - 20]); v4 = sg(x - a20); F = v1 + v2 + v3 + v4; S = F; }
        if (i >= 60) {
            a60 = avg5(60);
            const p = sg(e20[i] - e60[i]), q = sg(s20[i] - s60[i]), r = sg(x - a60);
            L = (p === q && p === r) ? 2 * p : 0;
            M = 2 * (sg(dif[i]) + sg(dif[i] - sig[i]));
            S = F + M + L;
        }
        return { time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: x,
            ema12: e12[i], ema26: e26[i], dif: dif[i], signal: sig[i], ema20: e20[i], sma20: s20[i], ema60: e60[i], sma60: s60[i], ema120: e120[i], sma120: s120[i],
            avg5_20: a20, avg5_60: a60, v1, v2, v3, v4, F, M, L, S,
            color: S === null ? '' : (S > 1 ? 'G' : S < -1 ? 'B' : 'Y'),
            bd: bd[i], atrx: atrx[i], dk20: dk20[i], dk60: dk60[i], dk120: dk120[i],
            risk: (dk20[i] !== null && dk60[i] !== null && dk120[i] !== null) ? dk20[i] + dk60[i] + dk120[i] : null,
            lastTime: bar.lastTime };
    });
}
const COLS = ['time', 'open', 'high', 'low', 'close', 'ema12', 'ema26', 'dif', 'signal', 'ema20', 'sma20', 'ema60', 'sma60', 'ema120', 'sma120', 'avg5_20', 'avg5_60', 'v1', 'v2', 'v3', 'v4', 'F', 'M', 'L', 'S', 'color', 'bd', 'atrx', 'dk20', 'dk60', 'dk120', 'risk'];
const csv = (rows, cols) => cols.join(',') + '\n' + rows.map(r => cols.map(k => typeof r[k] === 'string' ? r[k] : num(r[k])).join(',')).join('\n') + '\n';

fs.readdirSync(FIX).filter(f => f.endsWith('.json') && !f.endsWith('.1h.json')).forEach(f => {
    const name = f.replace(/\.json$/, ''), hint = HINTS[name] || name;
    const json = JSON.parse(fs.readFileSync(path.join(FIX, f), 'utf8'));
    const parsed = R.tcParseYahooChart(json, hint);
    let daily = parsed.bars, merge = null;
    const hFile = path.join(FIX, name + '.1h.json');
    if (fs.existsSync(hFile)) {
        // 最新幾天的日線是空的：用小時線合成日線，只補最後一根有效日線之後的日子
        const hb = R.tcParseYahooIntraday(JSON.parse(fs.readFileSync(hFile, 'utf8')), hint).bars;
        const merged = R.tcMergeBars(parsed.bars, hb);
        merge = { yahooLastDate: R.tcYahooLastDate(json, hint), lastDailyBar: parsed.bars[parsed.bars.length - 1].time, hourlyDays: hb.map(x => x.time), added: merged.slice(parsed.bars.length) };
        daily = merged;
    }
    const listed = R.tcIsListed(parsed.firstTrade, daily);
    const info = { fixture: name, symbolHint: hint, tz: parsed.tz, firstTrade: parsed.firstTrade || null, listed, merge, D: null, W: null };
    ['D', 'W'].forEach(tf => {
        const bars = tf === 'W' ? R.tcAggregateWeekly(daily) : daily;
        const rows = detailRows(bars);
        fs.writeFileSync(path.join(OUT, name + '.' + tf + '.csv'), csv(rows, tf === 'W' ? COLS.concat('lastTime') : COLS));
        const m = R.tcBuildModel(daily, tf, 'M', { hideFirst: listed ? 0 : R.TREND_HIDE_WARMUP });
        const cnt = { G: 0, Y: 0, B: 0, none: 0 };
        rows.forEach(r => { cnt[r.color || 'none']++; });
        info[tf] = { total: m.total, hidden: m.hidden, firstShown: m.times[0], lastTime: m.lastTime, colorCount: cnt, dots: m.dots, change: m.change };
    });
    info.summary = R.tcSummary(daily, 'M');
    info.signals = {};
    [[false, false], [false, true], [true, false], [true, true]].forEach(([drop, wd]) => {
        info.signals['dropLastDaily=' + drop + ',weekDone=' + wd] = R.tcSignals(daily, 'M', { dropLastDaily: drop, weekDone: wd });
    });
    fs.writeFileSync(path.join(OUT, name + '.model.json'), JSON.stringify(info, null, 1));
    console.log('已輸出 ' + name);
});
