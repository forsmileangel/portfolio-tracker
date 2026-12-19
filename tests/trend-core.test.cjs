const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'portfolio-tracker-v15.html'), 'utf8');
const from = html.indexOf('// #region Trend Core BEGIN (pure)');
const to = html.indexOf('// #endregion Trend Core END');
assert.ok(from >= 0 && to > from, 'Trend Core block found');
const ctx = vm.createContext({});
vm.runInContext(html.slice(from, to), ctx);
const T = ctx;
const J = v => JSON.parse(JSON.stringify(v)); // strip cross-realm prototypes
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const mk = (time, o, h, l, c) => ({ time, open: o, high: h, low: l, close: c });
const barsFrom = closes => closes.map((c, i) => mk('2025-01-' + String(i + 1).padStart(2, '0'), c, c + 1, c - 1, c));
const day = i => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10);
const series = closes => closes.map((c, i) => mk(day(i), c, c + 1, c - 1, c));

test('tcSMA / tcEMA hand-computed, short arrays, leading nulls', () => {
    assert.deepEqual(J(T.tcSMA([1, 2, 3, 4, 5], 3)), [null, null, 2, 3, 4]);
    assert.deepEqual(J(T.tcSMA([1, 2], 3)), [null, null]);
    assert.deepEqual(J(T.tcSMA([null, 1, 2, 3, 4], 3)), [null, null, null, 2, 3]);
    const e = T.tcEMA([1, 2, 3, 4, 5], 3); // alpha .5, seed 2
    assert.deepEqual(J(e.slice(0, 2)), [null, null]);
    near(e[2], 2); near(e[3], 3); near(e[4], 4);
    const e2 = T.tcEMA([2, 4, 6, 8], 3); // seed 4, then .5*8+.5*4=6
    near(e2[2], 4); near(e2[3], 6);
    assert.deepEqual(J(T.tcEMA([1, 2], 3)), [null, null]);
    const e3 = T.tcEMA([null, null, 1, 2, 3, 4], 3);
    assert.deepEqual(J(e3.slice(0, 4)), [null, null, null, null]);
    near(e3[4], 2); near(e3[5], 3);
    const e4 = T.tcEMA([1, 2, 3, null, 5], 3);
    assert.equal(e4[3], null); assert.equal(e4[4], null);
});

test('tcTrueRange with a gap', () => {
    const tr = T.tcTrueRange([mk('a', 10, 12, 9, 11), mk('b', 15, 16, 14, 15)]);
    assert.deepEqual(J(tr), [3, 5]); // max(2, |16-11|, |14-11|)
});

test('tcAggregateWeekly', () => {
    const d = [
        mk('2026-01-05', 1, 5, 1, 2), mk('2026-01-06', 2, 6, 2, 3), mk('2026-01-09', 3, 4, 0.5, 4),
        mk('2026-01-13', 10, 11, 9, 10), // Tuesday, Monday missing
        mk('2026-01-14', 10, 12, 8, 9)
    ];
    const w = J(T.tcAggregateWeekly(d));
    assert.equal(w.length, 2);
    assert.deepEqual(w[0], { time: '2026-01-05', open: 1, high: 6, low: 0.5, close: 4, lastTime: '2026-01-09' });
    assert.deepEqual(w[1], { time: '2026-01-13', open: 10, high: 12, low: 8, close: 9, lastTime: '2026-01-14' });
    const y = J(T.tcAggregateWeekly([mk('2025-12-29', 1, 2, 1, 2), mk('2025-12-31', 2, 3, 2, 3), mk('2026-01-02', 3, 4, 3, 4)]));
    assert.equal(y.length, 1);
    assert.equal(y[0].time, '2025-12-29'); assert.equal(y[0].lastTime, '2026-01-02');
    assert.equal(y[0].close, 4);
    const t = J(T.tcAggregateWeekly([mk('2026-01-09', 1, 1, 1, 1), mk('2026-01-12', 2, 2, 2, 2)]));
    assert.equal(t.length, 2); assert.equal(t[1].time, '2026-01-12'); assert.equal(t[1].lastTime, '2026-01-12');
    assert.deepEqual(J(T.tcAggregateWeekly([])), []);
});

test('tcParseYahooChart', () => {
    const chart = (ts, q, meta) => ({ chart: { result: [{ meta, timestamp: ts, indicators: { quote: [q] } }] } });
    // 2025-03-10 00:00:00Z = 08:00 Taipei (03-10) = 20:00 NY previous day (03-09, EDT)
    const t0 = Date.UTC(2025, 2, 10, 0, 0) / 1000;
    const q = { open: [1, 2, 3], high: [2, 3, 4], low: [0.5, 1, 2], close: [1.5, 2.5, 3.5] };
    const tp = T.tcParseYahooChart(chart([t0, t0 + 86400, t0 + 2 * 86400], q, { exchangeTimezoneName: 'Asia/Taipei' }), 'X');
    assert.equal(tp.tz, 'Asia/Taipei');
    assert.deepEqual(J(tp.bars.map(b => b.time)), ['2025-03-10', '2025-03-11', '2025-03-12']);
    const ny = T.tcParseYahooChart(chart([t0], { open: [1], high: [2], low: [1], close: [1] }, { exchangeTimezoneName: 'America/New_York' }), 'X');
    assert.equal(ny.bars[0].time, '2025-03-09');
    // null rows dropped with timestamps
    const n = T.tcParseYahooChart(chart([t0, t0 + 86400, t0 + 2 * 86400],
        { open: [1, null, 3], high: [2, 3, 4], low: [1, 1, 2], close: [1, 2, 3] }, { exchangeTimezoneName: 'UTC' }), 'X');
    assert.deepEqual(J(n.bars.map(b => b.time)), ['2025-03-10', '2025-03-12']);
    // non-positive dropped
    const z = T.tcParseYahooChart(chart([t0], { open: [0], high: [2], low: [1], close: [1] }, { exchangeTimezoneName: 'UTC' }), 'X');
    assert.equal(z.bars.length, 0);
    // duplicate date keeps last
    const dup = T.tcParseYahooChart(chart([t0, t0 + 3600],
        { open: [1, 5], high: [2, 6], low: [1, 4], close: [1, 5] }, { exchangeTimezoneName: 'UTC' }), 'X');
    assert.equal(dup.bars.length, 1); assert.equal(dup.bars[0].close, 5);
    // v15.996 dividend adjustment: OHLC scaled by adjclose/close; missing ratio borrows the next later bar's; no adjclose -> unchanged
    const adjChart = (ts, q, adj) => ({ chart: { result: [{ meta: { exchangeTimezoneName: 'UTC' }, timestamp: ts, indicators: { quote: [q], adjclose: [{ adjclose: adj }] } }] } });
    const q4 = { open: [10, 10, 10, 10], high: [12, 12, 12, 12], low: [8, 8, 8, 8], close: [10, 10, 10, 10] };
    const t4 = [t0, t0 + 86400, t0 + 2 * 86400, t0 + 3 * 86400];
    const ad = T.tcParseYahooChart(adjChart(t4, q4, [8, null, 9, 10]), 'X').bars;
    assert.deepEqual(J(ad.map(b => b.close)), [8, 9, 9, 10]);          // 2nd bar has no ratio -> uses the 3rd bar's 0.9
    assert.deepEqual(J(ad.map(b => +b.high.toFixed(6))), [9.6, 10.8, 10.8, 12]);
    assert.deepEqual(J(ad.map(b => +b.low.toFixed(6))), [6.4, 7.2, 7.2, 8]);
    assert.deepEqual(J(ad.map(b => +b.open.toFixed(6))), [8, 9, 9, 10]);
    const last = T.tcParseYahooChart(adjChart(t4, q4, [9, 9, 10, null]), 'X').bars;                  // newest bar without adjclose stays as is
    assert.deepEqual(J(last.map(b => b.close)), [9, 9, 10, 10]);
    const odd = T.tcParseYahooChart(adjChart(t4, q4, [0, -5, 20, 10]), 'X').bars;                    // nonsense ratios (<= 0 or > 1) are ignored
    assert.deepEqual(J(odd.map(b => b.close)), [10, 10, 10, 10]);
    const noAdj = T.tcParseYahooChart(chart(t4, q4, { exchangeTimezoneName: 'UTC' }), 'X').bars;
    assert.deepEqual(J(noAdj.map(b => [b.open, b.high, b.low, b.close])), [[10, 12, 8, 10], [10, 12, 8, 10], [10, 12, 8, 10], [10, 12, 8, 10]]);
    // tz fallback
    const fb = (sym, hint) => T.tcParseYahooChart(chart([t0], { open: [1], high: [1], low: [1], close: [1] }, sym ? { symbol: sym } : {}), hint).tz;
    assert.equal(fb('2330.TW'), 'Asia/Taipei');
    assert.equal(fb('6488.TWO'), 'Asia/Taipei');
    assert.equal(fb('0700.HK'), 'Asia/Hong_Kong');
    assert.equal(fb('BTC-USD'), 'UTC');
    assert.equal(fb('AAPL'), 'America/New_York');
    assert.equal(fb(null, '2330.TW'), 'Asia/Taipei');
    // malformed never throws
    for (const bad of [null, undefined, {}, { chart: {} }, { chart: { result: [] } }, { chart: { result: [{}] } }, { chart: { result: [{ timestamp: [1], indicators: {} }] } }]) {
        const r = T.tcParseYahooChart(bad, 'AAPL');
        assert.deepEqual(J(r.bars), []);
        assert.equal(r.tz, 'America/New_York');
    }
});

test('tcTrendStates rule A', () => {
    const up = barsFrom(Array.from({ length: 30 }, (_, i) => 10 + i));
    const sA = T.tcTrendStates(up, 'A');
    assert.equal(sA.slice(0, 20).every(v => v === null), true);
    assert.equal(sA[20], 'G'); assert.equal(sA[29], 'G');
    const down = barsFrom(Array.from({ length: 30 }, (_, i) => 100 - i));
    assert.equal(T.tcTrendStates(down)[29], 'B');
    // rise then sharp drop: ema falls, sma lags less? turn gives Y at some point
    const turn = barsFrom([...Array.from({ length: 25 }, (_, i) => 10 + i), ...Array.from({ length: 25 }, () => 5)]);
    const st = J(T.tcTrendStates(turn, 'A'));
    assert.ok(st.includes('G') && st.includes('Y') && st.includes('B'));
    assert.deepEqual(J(T.tcTrendStates([], 'A')), []);
});

test('tcTrendStates rule B', () => {
    const up = barsFrom(Array.from({ length: 80 }, (_, i) => 10 + i));
    const s = T.tcTrendStates(up, 'B');
    assert.equal(s.slice(0, 60).every(v => v === null), true); // first i with sma60[i-1] is 60
    assert.equal(s[60], 'G'); assert.equal(s[79], 'G');
    const down = barsFrom(Array.from({ length: 80 }, (_, i) => 200 - i));
    assert.equal(T.tcTrendStates(down, 'B')[79], 'B');
    const mix = barsFrom([...Array.from({ length: 70 }, (_, i) => 10 + i), ...Array.from({ length: 50 }, () => 10)]);
    assert.ok(T.tcTrendStates(mix, 'B').includes('Y'));
});

test('tcTrendStates rule C', () => {
    const c = [...Array.from({ length: 20 }, () => 50), 60, 40];
    const s = T.tcTrendStates(barsFrom(c), 'C');
    assert.equal(s.slice(0, 20).every(v => v === null), true);
    assert.equal(s[20], 'G'); // 60 > c[0]
    assert.equal(s[21], 'Y'); // 40 < c[1] but i < 60
    const long = [...Array.from({ length: 60 }, () => 50), 40];
    assert.equal(T.tcTrendStates(barsFrom(long), 'C')[60], 'B');
    const mid = [...Array.from({ length: 40 }, () => 30), ...Array.from({ length: 20 }, () => 50), 45];
    assert.equal(T.tcTrendStates(barsFrom(mid), 'C')[60], 'Y'); // 45 < c[40]=50 but > c[0]=30
});

test('tcTrendStates rule D', () => {
    const up = barsFrom(Array.from({ length: 30 }, (_, i) => 10 + i));
    const s = T.tcTrendStates(up, 'D');
    assert.equal(s.slice(0, 19).every(v => v === null), true);
    assert.equal(s[19 + 3], 'G'); assert.equal(s[29], 'G');
    assert.equal(s[19], null);
    const down = barsFrom(Array.from({ length: 30 }, (_, i) => 100 - i));
    assert.equal(T.tcTrendStates(down, 'D')[29], 'B');
    const turn = barsFrom([...Array.from({ length: 25 }, (_, i) => 10 + i), 20]);
    assert.ok(T.tcTrendStates(turn, 'D').includes('Y'));
});

test('tcTrendStates rule H (20-pair first, 60-pair breaks ties)', () => {
    const ramp = Array.from({ length: 100 }, (_, i) => 10 + i); // ..109
    const up = barsFrom(ramp);
    const sUp = T.tcTrendStates(up, 'H');
    assert.equal(sUp.slice(0, 20).every(v => v === null), true);
    assert.equal(sUp[20], 'G'); assert.equal(sUp[99], 'G');
    // dip below EMA20 while MA20 still rises: A is gray, H stays green because both 60-lines rise
    const dip = barsFrom([...ramp, 95]);
    assert.equal(T.tcTrendStates(dip, 'A')[100], 'Y');
    assert.equal(T.tcTrendStates(dip, 'H')[100], 'G');
    // mirror: bounce above EMA20 in a downtrend stays black
    const fall = Array.from({ length: 100 }, (_, i) => 200 - i); // ..101
    const bounce = barsFrom([...fall, 115]);
    assert.equal(T.tcTrendStates(bounce, 'A')[100], 'Y');
    assert.equal(T.tcTrendStates(bounce, 'H')[100], 'B');
    // 20-pair agreement wins even against the 60-pair
    assert.equal(T.tcTrendStates(barsFrom(fall), 'H')[99], 'B');
    // 20s disagree and 60-lines not available yet -> gray
    const young = barsFrom([...Array.from({ length: 30 }, (_, i) => 10 + i), 25]);
    assert.equal(T.tcTrendStates(young, 'H')[30], 'Y');
    // flat series: nothing rises or falls -> gray
    assert.equal(T.tcTrendStates(barsFrom(Array.from({ length: 70 }, () => 50)), 'H')[69], 'Y');
});

test('tcTrendStates rule V (votes; v15.995)', () => {
    const up = barsFrom(Array.from({ length: 130 }, (_, i) => 10 + i));
    const sUp = T.tcTrendStates(up, 'V');
    assert.equal(sUp.slice(0, 19).every(v => v === null), true);   // under 20 bars: not enough history
    assert.equal(sUp[19], 'G'); assert.equal(sUp[59], 'G'); assert.equal(sUp[129], 'G');
    const down = barsFrom(Array.from({ length: 130 }, (_, i) => 300 - i));
    assert.equal(T.tcTrendStates(down, 'V')[19], 'B'); assert.equal(T.tcTrendStates(down, 'V')[129], 'B');
    // flat series: every vote is 0 -> gray
    assert.equal(T.tcTrendStates(barsFrom(Array.from({ length: 70 }, () => 50)), 'V')[69], 'Y');
    // fixed pseudo-random walk; expected colours come from the reference module the rule was scored with
    let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const cl = []; let p = 100;
    for (let i = 0; i < 260; i++) { p = Math.round(p * (1 + (rnd() - 0.5) * 0.06 + 0.012 * Math.sin(i / 17)) * 100) / 100; cl.push(p); }
    const st = T.tcTrendStates(barsFrom(cl), 'V');
    assert.equal(J(st).map(x => x || '-').join(''), '-'.repeat(19) + 'G'.repeat(40) + 'YY' + 'B'.repeat(56) + 'G'.repeat(46) + 'BYY' + 'B'.repeat(56) + 'Y' + 'G'.repeat(37));
    // causal: cutting the series never changes earlier colours
    assert.deepEqual(J(T.tcTrendStates(barsFrom(cl.slice(0, 180)), 'V')), J(st.slice(0, 180)));
    // a tcSummary / tcSignals caller can use the rule name directly
    assert.equal(T.tcTrendStates([], 'V').length, 0);
});

test('tcTrendStates rule R (recent-stack; v15.997)', () => {
    const up = barsFrom(Array.from({ length: 130 }, (_, i) => 10 + i));
    const sUp = T.tcTrendStates(up, 'R');
    assert.equal(sUp.slice(0, 19).every(v => v === null), true);   // under 20 bars: not enough history
    assert.equal(sUp[19], 'G'); assert.equal(sUp[59], 'G'); assert.equal(sUp[129], 'G');
    const down = barsFrom(Array.from({ length: 130 }, (_, i) => 300 - i));
    assert.equal(T.tcTrendStates(down, 'R')[19], 'B'); assert.equal(T.tcTrendStates(down, 'R')[129], 'B');
    assert.equal(T.tcTrendStates(barsFrom(Array.from({ length: 70 }, () => 50)), 'R')[69], 'Y');
    assert.equal(T.tcTrendStates([], 'R').length, 0);
    // real adjusted closes (130 bars each) where R and V differ; expected colours come from the reference module R was scored with
    const cases = [
        // AMD 2026-12-03: long-standing downtrend, all four short votes flip up: turns green at once (V: black)
        { tail: 'BBBBBG', v: 'B', cl: [510.13, 521.54, 542.52, 523.2, 466.38, 490.33, 475.51, 452.4, 488.45, 511.57, 547.26, 507.29, 512.48, 537.37, 551.63, 519.85, 519.74, 532.57, 521.58, 539.49, 580.91, 540.88, 517.82, 552.05, 516.11, 517.41, 546.72, 557.89, 534.39, 548.13, 529.14, 500.94, 495.76, 503.57, 544.43, 552.33, 539.69, 521.95, 494.95, 454.62, 429.56, 485.39, 476.15, 484.64, 518.58, 482.05, 489.28, 483.36, 469.56, 474.32, 482.93, 483.01, 514.39, 506, 484.39, 466.42, 469.46, 473.25, 456.75, 479.18, 480.93, 476.67, 465.58, 470.72, 459.61, 457.06, 456.16, 477.57, 505.74, 521.1, 503.6, 516.13, 493.41, 504.2, 512.5, 545.09, 559.82, 615.52, 623.77, 614.61, 629.26, 630.63, 607.87, 607.57, 611.76, 615.73, 633.91, 631.75, 649.42, 645.86, 620.68, 608.1, 594.24, 605.53, 570.82, 562.23, 528.75, 538.05, 534.74, 552.72, 507.93, 516.79, 531.28, 560.26, 578.44, 566.42, 504.8, 466.84, 483.9, 488.78, 404.4, 449.04, 508.58, 515.21, 552.9, 585.3, 534.06, 504.28, 503.41, 530.14, 489.19, 424.39, 453.46, 413.27, 406.03, 424.54, 427.78, 463.7, 457.75, 490.43] },
        // MSTR 2025-04-09: young downtrend, +24.8% day without all four short votes: stays black (V: gray)
        { tail: 'GBBBBB', v: 'Y', cl: [164.64, 163.41, 176.51, 186.09, 192.2, 188.91, 183.34, 212.59, 201.67, 194.31, 194.09, 193.42, 215.86, 219.05, 219.7, 213.95, 235.89, 234.34, 255.34, 258.24, 247.31, 244.5, 229.71, 222.99, 227.8, 257.81, 270.81, 270.42, 340, 356.59, 328.38, 327.67, 340.65, 384.79, 430.54, 473.83, 397.28, 421.88, 403.45, 353.69, 388.84, 387.47, 380.3, 373.43, 406, 386.4, 395.01, 365.34, 377.32, 411.4, 392.19, 408.67, 408.5, 386.42, 349.64, 326.46, 364.2, 332.23, 358.18, 341.05, 330, 302.96, 289.62, 300.01, 339.66, 379.09, 341.43, 331.7, 327.91, 328.4, 342.17, 360.62, 367, 396.5, 389.1, 377.31, 373.12, 353.67, 347.92, 335.93, 341.25, 340.09, 334.79, 347.09, 348.31, 336.7, 325.46, 327.56, 334.62, 319.46, 326.82, 324.92, 337.73, 333.97, 318.67, 323.92, 299.69, 282.76, 250.51, 263.27, 240.05, 255.43, 250.92, 275.15, 308.55, 304.11, 287.18, 239.27, 260.59, 262.55, 263.26, 297.49, 294.27, 283.19, 304.23, 302.07, 304, 335.72, 341.81, 329.31, 324.59, 289.41, 288.27, 306.02, 312.54, 282.28, 293.61, 268.14, 237.95, 296.86] },
        // TSLL 2023-10-09: short votes tied, close above both 20 lines, last full short vote was up: stays green (V: gray)
        { tail: 'BBYGGG', v: 'Y', cl: [9.8, 9.25, 9.22, 9.16, 9.33, 8.86, 9.24, 9.18, 9.33, 9.13, 8.85, 7.55, 7.7, 7.51, 7.37, 6.9, 7.33, 7.61, 7.43, 7.34, 7.36, 7.38, 7.99, 8.12, 7.92, 7.89, 8.14, 7.84, 7.72, 7.73, 8.24, 8.44, 8.68, 9.3, 9.07, 8.86, 8.97, 9.6, 10.2, 10.4, 10.68, 11.18, 11.46, 11.74, 12.02, 12.83, 13.6, 14.05, 14.82, 14.62, 14.56, 14.94, 16.14, 14.8, 15.24, 14.54, 13.21, 13.98, 14.49, 14.58, 14.93, 16.48, 16.7, 16.17, 15.98, 15.54, 15.57, 15.75, 16.26, 16.56, 17.36, 17.62, 17.43, 14.89, 14.63, 15.4, 15.05, 14.98, 14.24, 15.14, 15.2, 14.67, 14.08, 14.5, 14.03, 13.82, 13.69, 13.08, 13.32, 13.08, 12.86, 12.31, 11.72, 11.21, 10.92, 12.13, 12.28, 12.55, 12.01, 12.67, 12.7, 14.14, 14.13, 14.21, 13.13, 14.05, 13.68, 13.62, 13.38, 15.41, 14.88, 15.2, 15.59, 15.45, 14.68, 14.76, 14.45, 13.87, 12.98, 13.14, 12.93, 12.62, 13.08, 13.4, 13.5, 13.09, 14.25, 14.13, 14.18, 14.1] },
    ];
    for (const k of cases) {
        const st = J(T.tcTrendStates(barsFrom(k.cl), 'R'));
        assert.equal(st.slice(-6).join(''), k.tail);
        assert.equal(T.tcTrendStates(barsFrom(k.cl), 'V')[k.cl.length - 1], k.v);
        // causal: cutting the series never changes earlier colours
        assert.deepEqual(J(T.tcTrendStates(barsFrom(k.cl.slice(0, 100)), 'R')), st.slice(0, 100));
    }
});

test('tcTrendStates rule M (MACD consensus; v15.998)', () => {
    const up = barsFrom(Array.from({ length: 130 }, (_, i) => 10 + i));
    const sUp = T.tcTrendStates(up, 'M');
    assert.equal(sUp.slice(0, 19).every(v => v === null), true);   // under 20 bars: not enough history
    assert.equal(sUp[19], 'G'); assert.equal(sUp[59], 'G'); assert.equal(sUp[129], 'G');
    const down = barsFrom(Array.from({ length: 130 }, (_, i) => 300 - i));
    assert.equal(T.tcTrendStates(down, 'M')[19], 'B'); assert.equal(T.tcTrendStates(down, 'M')[129], 'B');
    assert.equal(T.tcTrendStates(barsFrom(Array.from({ length: 70 }, () => 50)), 'M')[69], 'Y');
    assert.equal(T.tcTrendStates([], 'M').length, 0);
    // real adjusted closes (160 bars each); `tail` is the original indicator's colour of the last six bars, read from the TradingView chart
    const cases = [
        // AMD 2020-05-05: uptrend, histogram already negative and the 60-period votes no longer agree: gray (R: green)
        { tail: 'GGGYGY', r: 'G', cl: [30.99, 30.42, 30.29, 30.05, 30.64, 29.52, 29.54, 29.47, 28.72, 28.99, 28.76, 28.31, 28.68, 29.01, 28.93, 28.23, 28.46, 28.38, 29.75, 30.53, 30.72, 30.81, 31.14, 30.97, 32.03, 31.51, 31.36, 31.72, 32.71, 33.69, 33.03, 33.13, 33.93, 34.89, 36.29, 36.15, 35.93, 36.28, 36.29, 36.31, 36.71, 37.52, 38.35, 38.56, 39.88, 41.29, 40.98, 39.52, 39.15, 39.79, 38.99, 39.41, 39.15, 38.73, 38.9, 39.69, 39.62, 39.63, 38.93, 39.44, 39.47, 42.59, 41.15, 42.35, 42.77, 42.3, 42.83, 44.15, 45.46, 46.54, 46.63, 46.18, 45.52, 45.86, 49.1, 48.6, 48.39, 48.25, 47.83, 48.97, 48.17, 48.75, 48.21, 48.55, 49.77, 50.93, 51.05, 51.43, 51.71, 50.35, 49.26, 50.53, 47.51, 48.78, 47, 48.02, 49.45, 49.84, 49.32, 49.73, 52.26, 53.8, 53.89, 54.53, 55.31, 56.89, 58.9, 57.27, 53.28, 49.12, 47.57, 47.49, 44.01, 45.48, 47.46, 46.75, 50.11, 48.11, 48.59, 43.27, 45.38, 45.7, 39.01, 43.9, 38.71, 41.88, 39.12, 39.82, 39.61, 41.64, 46.22, 44.63, 47.5, 46.58, 47.86, 45.48, 43.66, 44.49, 42.59, 47.52, 47.56, 48.79, 48.38, 50.94, 54.93, 54.99, 56.95, 56.6, 56.97, 52.92, 55.92, 55.9, 56.18, 56.49, 55.51, 53.66, 52.39, 49.88, 52.56, 52.19] },
        // USD 2026-09-17: same short and mid votes as a gray bar nine days earlier, but DIF and histogram now both negative: black (R: gray)
        { tail: 'BBBBBB', r: 'Y', cl: [60.4983, 58.2971, 57.5799, 54.3628, 49.801, 49.1635, 55.4385, 57.9584, 56.9126, 58.5361, 56.2951, 55.05, 55.8867, 57.0919, 57.0122, 57.8986, 57.9783, 58.7353, 60.5779, 55.6178, 52.6397, 54.0042, 51.1456, 53.0879, 53.4365, 50.1496, 53.546, 54.5421, 55.2293, 52.7193, 51.4942, 53.0381, 53.048, 52.1616, 52.1018, 49.1735, 50.4982, 50.807, 52.0126, 47.3458, 45.5808, 43.0679, 47.8145, 49.739, 50.2775, 50.8558, 52.3715, 56.8389, 58.8233, 61.7151, 63.0513, 66.3818, 67.9374, 68.6554, 71.0087, 70.6098, 70.2509, 73.8706, 73.8108, 80.0232, 82.2169, 77.7995, 78.687, 77.5402, 77.9291, 77.4405, 80.791, 88.3994, 87.0433, 95.0306, 98.7501, 95.8383, 99.3783, 104.1647, 95.3597, 91.8696, 90.9721, 95.6588, 94.8811, 94.9309, 101.0934, 99.5279, 101.2031, 101.8313, 108.0637, 113.2091, 111.9227, 106.3386, 88.4293, 94.9808, 93.5648, 86.5148, 95.7386, 97.733, 106.528, 97.6033, 98.8299, 108.4027, 110.1777, 96.5762, 95.9701, 100.5139, 92.4349, 97.9074, 104.119, 94.6718, 87.3917, 90.2378, 85.5642, 90.4276, 93.9228, 96.8289, 89.0794, 94.7617, 92.1752, 85.3844, 82.1488, 83.1274, 90.0281, 92.4249, 90.817, 85.6241, 80.0816, 75.7375, 68.687, 77.4651, 78.5836, 81.2101, 89.6486, 90.4975, 90.4176, 93.5434, 88.9596, 89.1693, 93.7031, 95.1911, 94.0327, 95.4208, 88.2405, 84.7453, 85.2546, 84.3558, 79.3026, 81.9291, 81.1002, 88.6999, 82.708, 84.5256, 81.6794, 84.0562, 85.0548, 88.6799, 89.5787, 89.4489, 84.7952, 85.9436, 78.324, 78.6935, 79.6022, 84.4956] },
        // TSLA 2023-10-16: histogram turns negative the day after a gray bar: leaves gray at once (R: gray)
        { tail: 'GGGGYB', r: 'Y', cl: [205.71, 202.77, 190.9, 197.79, 193.81, 187.71, 182, 172.92, 173.44, 174.48, 183.26, 180.45, 184.13, 180.13, 183.25, 197.58, 191.15, 192.22, 190.41, 191.81, 189.19, 193.88, 195.28, 207.46, 194.77, 192.58, 185.52, 185.06, 184.51, 186.79, 180.54, 185.9, 185, 187.04, 184.31, 180.59, 162.99, 165.08, 162.55, 160.67, 153.75, 160.19, 164.31, 161.83, 160.31, 160.61, 161.2, 170.06, 171.79, 169.15, 168.54, 172.08, 167.98, 166.35, 166.52, 173.86, 176.89, 180.14, 188.87, 185.77, 182.9, 184.47, 193.17, 201.16, 203.93, 207.52, 213.97, 217.61, 221.31, 224.57, 234.86, 244.4, 249.83, 258.71, 256.79, 255.9, 260.54, 274.45, 259.46, 264.61, 256.6, 241.05, 250.21, 256.24, 257.5, 261.77, 279.82, 282.48, 276.54, 274.43, 269.61, 269.79, 271.99, 277.9, 281.38, 290.38, 293.34, 291.26, 262.9, 260.02, 269.06, 265.28, 264.35, 255.71, 266.44, 267.43, 261.07, 254.11, 259.32, 253.86, 251.45, 249.7, 242.19, 245.34, 242.65, 239.76, 232.96, 225.6, 219.22, 215.49, 231.28, 233.19, 236.86, 230.04, 238.59, 238.82, 257.18, 256.9, 258.08, 245.01, 256.49, 251.92, 251.49, 248.5, 273.58, 267.48, 271.3, 276.04, 274.39, 265.28, 266.5, 262.59, 255.7, 244.88, 246.99, 244.12, 240.5, 246.38, 250.22, 251.6, 246.53, 261.16, 260.05, 260.53, 259.67, 263.62, 262.99, 258.87, 251.12, 253.92] },
    ];
    for (const k of cases) {
        const st = J(T.tcTrendStates(barsFrom(k.cl), 'M'));
        assert.equal(st.slice(-6).join(''), k.tail);
        assert.equal(T.tcTrendStates(barsFrom(k.cl), 'R')[k.cl.length - 1], k.r);   // the previous rule got this bar wrong
        // causal: cutting the series never changes earlier colours
        assert.deepEqual(J(T.tcTrendStates(barsFrom(k.cl.slice(0, 120)), 'M')), st.slice(0, 120));
    }
    // no memory of the previous colour: appending the same last bars to a different history with identical indicator inputs is covered by
    // the causal check above; here make sure a histogram flip alone can change the colour (same closes except the last one)
    const base = cases[0].cl.slice(0, -1);
    const hi = J(T.tcTrendStates(barsFrom(base.concat([base[base.length - 1] * 1.2])), 'M')), lo = J(T.tcTrendStates(barsFrom(base.concat([base[base.length - 1] * 0.8])), 'M'));
    assert.equal(hi[hi.length - 1], 'G'); assert.equal(lo[lo.length - 1], 'B');
});

test('tcLastChange', () => {
    const times = ['t0', 't1', 't2', 't3', 't4'];
    assert.deepEqual(J(T.tcLastChange([], [])), { insufficient: true });
    assert.deepEqual(J(T.tcLastChange(['G', null], ['a', 'b'])), { insufficient: true });
    assert.deepEqual(J(T.tcLastChange([null, null, 'G', 'G', 'G'], times)),
        { insufficient: false, cur: 'G', prev: null, barsAgo: 2, since: 't2' });
    assert.deepEqual(J(T.tcLastChange(['G', 'G', 'G', 'G', 'G'], times)),
        { insufficient: false, cur: 'G', prev: null, barsAgo: 4, since: 't0' });
    assert.deepEqual(J(T.tcLastChange(['G', 'G', 'Y', 'Y', 'B'], times)),
        { insufficient: false, cur: 'B', prev: 'Y', barsAgo: 0, since: 't4' });
    assert.deepEqual(J(T.tcLastChange(['G', 'G', 'B', 'B', 'B'], times)),
        { insufficient: false, cur: 'B', prev: 'G', barsAgo: 2, since: 't2' });
});

test('tcSignal', () => {
    const t = ['t0', 't1', 't2', 't3', 't4', 't5'];
    // insufficient
    assert.deepEqual(J(T.tcSignal([], [], -1)), { insufficient: true });
    assert.deepEqual(J(T.tcSignal(['G', null], ['a', 'b'], 1)), { insufficient: true });
    assert.deepEqual(J(T.tcSignal(['G'], ['a'], 3)), { insufficient: true });
    // direct change G -> B on the latest bar
    assert.deepEqual(J(T.tcSignal(['G', 'G', 'G', 'B'], t, 3)),
        { insufficient: false, cur: 'B', prev: 'G', prev2: null, since: 't3', barsAgo: 0, prevSince: 't0', prevBars: 3 });
    // via gray with prev2: B B Y G G -> cur G since t3, prev Y (1 bar), prev2 B
    assert.deepEqual(J(T.tcSignal(['B', 'B', 'Y', 'G', 'G'], t, 4)),
        { insufficient: false, cur: 'G', prev: 'Y', prev2: 'B', since: 't3', barsAgo: 1, prevSince: 't2', prevBars: 1 });
    // prev run starts at warm-up -> prev2 null
    assert.deepEqual(J(T.tcSignal([null, 'Y', 'Y', 'G'], t, 3)),
        { insufficient: false, cur: 'G', prev: 'Y', prev2: null, since: 't3', barsAgo: 0, prevSince: 't1', prevBars: 2 });
    // warm-up -> colour is not a signal
    const w = J(T.tcSignal([null, null, 'G', 'G'], t, 3));
    assert.equal(w.prev, null); assert.equal(w.prev2, null); assert.equal(w.since, 't2'); assert.equal(w.barsAgo, 1);
    // upto excludes later bars: the B at index 4 is ignored
    assert.deepEqual(J(T.tcSignal(['Y', 'G', 'G', 'G', 'B'], t, 3)),
        { insufficient: false, cur: 'G', prev: 'Y', prev2: null, since: 't1', barsAgo: 2, prevSince: 't0', prevBars: 1 });
});

test('tcSignals: completed bars only', () => {
    const up = Array.from({ length: 140 }, (_, i) => 100 + i);
    const crash = Array.from({ length: 30 }, (_, i) => 230 - i * 6);
    const daily = series([...up, ...crash]); // 2024-01-01 (Mon) ..
    const n = daily.length;
    const full = T.tcSignals(daily, 'A', {});
    const s = T.tcTrendStates(daily, 'A');
    // daily: without drop equals tcSignal on the full array; with drop equals tcSignal up to n-2
    assert.deepEqual(J(full.D), J(T.tcSignal(s, daily.map(b => b.time), n - 1)));
    const dropped = T.tcSignals(daily, 'A', { dropLastDaily: true, weekDone: true });
    assert.deepEqual(J(dropped.D), J(T.tcSignal(s, daily.map(b => b.time), n - 2)));
    // a change on the last bar disappears when that bar is still forming
    const flip = series([...up, 50]);
    const fs = T.tcTrendStates(flip, 'A');
    assert.notEqual(fs[fs.length - 1], fs[fs.length - 2]);
    assert.equal(T.tcSignals(flip, 'A', {}).D.barsAgo, 0);
    assert.equal(T.tcSignals(flip, 'A', { dropLastDaily: true }).D.cur, fs[fs.length - 2]);
    // weekly: weekDone true counts the last week, false excludes it
    const wk = T.tcAggregateWeekly(daily);
    const ws = T.tcTrendStates(wk, 'A');
    const wt = wk.map(b => b.time);
    assert.deepEqual(J(T.tcSignals(daily, 'A', { weekDone: true }).W), J(T.tcSignal(ws, wt, wk.length - 1)));
    assert.deepEqual(J(T.tcSignals(daily, 'A', { weekDone: false }).W), J(T.tcSignal(ws, wt, wk.length - 2)));
    assert.equal(full.W.insufficient, false); assert.equal(full.D.insufficient, false);
    assert.equal(full.D.cur, 'B'); assert.equal(full.D.prev !== null, true);
    // empty input
    assert.deepEqual(J(T.tcSignals([], 'A', { dropLastDaily: true, weekDone: true })), { D: { insufficient: true }, W: { insufficient: true } });
});

test('tcSignals: dropped daily bar that is the only bar of a new week', () => {
    // 2024-01-01 is a Monday; 7*k days later is a Monday too. Mon..Fri bars for 30 weeks, then one Monday bar.
    const bars = [];
    let c = 100;
    for (let w = 0; w < 30; w++) for (let d = 0; d < 5; d++) { c += (w < 26 ? 1 : -3); bars.push(mk(day(w * 7 + d), c, c + 1, c - 1, c)); }
    const lastFri = bars[bars.length - 1].time;
    bars.push(mk(day(30 * 7), 1, 2, 0.5, 1)); // new week, single (forming) bar
    const wkAll = T.tcAggregateWeekly(bars);
    const wkKept = T.tcAggregateWeekly(bars.slice(0, -1));
    assert.equal(wkAll.length, wkKept.length + 1);
    const ws = T.tcTrendStates(wkKept, 'A'), wt = wkKept.map(b => b.time);
    // dropped + the previous week (ending lastFri) is finished -> its weekly bar counts
    const done = T.tcSignals(bars, 'A', { dropLastDaily: true, weekDone: true });
    assert.deepEqual(J(done.W), J(T.tcSignal(ws, wt, wkKept.length - 1)));
    assert.equal(done.W.insufficient, false);
    assert.equal(done.W.prev !== null, true);
    assert.equal(T.tcWeekKey(lastFri), wkKept[wkKept.length - 1].time);
    // not finished -> one more weekly bar excluded
    const notDone = T.tcSignals(bars, 'A', { dropLastDaily: true, weekDone: false });
    assert.deepEqual(J(notDone.W), J(T.tcSignal(ws, wt, wkKept.length - 2)));
    // tcSummary unchanged: still sees the forming bar's week
    assert.equal(T.tcSummary(bars, 'A').W.bars, wkAll.length);
});

test('tcDeductionIdx / tcPriceDeduction', () => {
    assert.equal(T.tcDeductionIdx(100, 20), 79);
    assert.equal(T.tcDeductionIdx(21, 20), 0);
    assert.equal(T.tcDeductionIdx(20, 20), null);
    assert.equal(T.tcDeductionIdx(0, 20), null);
    const d = T.tcPriceDeduction([100, 110, 121], 1);
    assert.equal(d[0], null); near(d[1], 10); near(d[2], 10);
    const z = T.tcPriceDeduction([0, 5, 6], 1);
    assert.equal(z[1], null); near(z[2], 20);
    assert.deepEqual(J(T.tcPriceDeduction([1, 2], 5)), [null, null]);
});

test('tcBuildModel / tcSummary shapes', () => {
    const e = T.tcBuildModel([], 'D', 'A');
    assert.deepEqual(J(e.bars), []); assert.deepEqual(J(e.dots), []);
    assert.deepEqual(J(e.change), { insufficient: true });
    assert.equal(e.lastTime, null); assert.equal(e.tf, 'D'); assert.equal(e.rule, 'A');
    for (const k of ['times', 'states', 'ema20', 'sma20', 'ema60', 'sma60', 'ema120', 'sma120', 'bd', 'atrx', 'dk20', 'dk60', 'dk120', 'risk']) {
        assert.deepEqual(J(e[k]), [], k);
    }
    assert.deepEqual(J(T.tcSummary([], 'A')), {
        D: { insufficient: true, bars: 0 }, W: { insufficient: true, bars: 0 }, lastTime: null
    });

    const small = series(Array.from({ length: 15 }, (_, i) => 10 + i));
    const m = T.tcBuildModel(small, 'D', 'A');
    assert.equal(m.dots.length, 0);
    assert.equal(m.states.every(v => v === null), true);
    assert.equal(m.change.insufficient, true);
    assert.equal(m.lastTime, small[14].time);
    near(m.bd[0], 2 / 10 * 100);

    const big = series(Array.from({ length: 170 }, (_, i) => 100 + i));
    const dm = T.tcBuildModel(big, 'D', 'A');
    assert.deepEqual(J(dm.dots.map(d => [d.n, d.index])), [[20, 149], [60, 109], [120, 49]]);
    assert.equal(dm.dots[0].time, big[149].time); assert.equal(dm.dots[0].low, big[149].low);
    assert.equal(dm.ema120[119] !== null && dm.ema120[118] === null, true);
    near(dm.risk[169], dm.dk20[169] + dm.dk60[169] + dm.dk120[169]);
    assert.equal(dm.risk[118], null);
    assert.equal(dm.change.cur, 'G');

    const wm = T.tcBuildModel(big, 'W', 'A');
    assert.ok(wm.bars.length >= 24 && wm.bars.length <= 26); // 170 days ~ 25 weeks
    assert.equal(wm.sma60.every(v => v === null), true);
    assert.equal(wm.sma120.every(v => v === null), true);
    assert.equal(wm.ema60.every(v => v === null), true);
    assert.equal(wm.dk60.every(v => v === null), true);
    assert.equal(wm.dk120.every(v => v === null), true);
    assert.equal(wm.risk.every(v => v === null), true);
    assert.deepEqual(J(wm.dots.map(d => d.n)), [20]);
    assert.equal(wm.lastTime, big[169].time);
    assert.equal(wm.dots[0].index, wm.bars.length - 21);

    const sum = T.tcSummary(big, 'A');
    assert.equal(sum.D.bars, 170); assert.equal(sum.W.bars, wm.bars.length);
    assert.equal(sum.lastTime, big[169].time);
    assert.equal(sum.D.cur, 'G');
});

test('tcFetchSymbols: index aliases and caret fallback (v15.994)', () => {
    assert.deepEqual(J(T.tcFetchSymbols('SPX', 'US')), ['^GSPC']);
    assert.deepEqual(J(T.tcFetchSymbols(' sox ', 'US')), ['^SOX']);
    assert.deepEqual(J(T.tcFetchSymbols('DJUSSC', 'US')), ['^DJUSSC']);
    assert.deepEqual(J(T.tcFetchSymbols('AAPL', 'US')), ['AAPL', '^AAPL']);
    assert.deepEqual(J(T.tcFetchSymbols('^GSPC', 'US')), ['^GSPC']);
    assert.deepEqual(J(T.tcFetchSymbols('BRK-B', 'US')), ['BRK-B']);
    assert.deepEqual(J(T.tcFetchSymbols('2330.TW', 'TW')), ['2330.TW']);
    assert.deepEqual(J(T.tcFetchSymbols('HSI', 'HK')), ['HSI']);
    assert.deepEqual(J(T.tcFetchSymbols('BTC-USD', 'CRYPTO')), ['BTC-USD']);
    assert.deepEqual(J(T.tcFetchSymbols('', 'US')), []);
});

// ── v15.998：指數歷史分頁＋小時線合成日線（Gemini 4 Neon 撰寫的測試）──
test('tcSheetDate', () => {
    // accepted formats
    assert.equal(T.tcSheetDate('2021/10/5 下午 4:00:00'), '2021-10-05');
    assert.equal(T.tcSheetDate('2021-10-05'), '2021-10-05');
    assert.equal(T.tcSheetDate('2021.10.5'), '2021-10-05');
    assert.equal(T.tcSheetDate('10/5/2021 16:00:00'), '2021-10-05');
    assert.equal(T.tcSheetDate('10/5/2021'), '2021-10-05');
    assert.equal(T.tcSheetDate('  2024-02-29T16:00:00Z  '), '2024-02-29');
    // rejected formats & bad inputs
    for (const v of [
        '2021-00-10', '2021-13-10', '2021-10-00', '2021-10-32',
        '0/5/2021', '13/5/2021 16:00:00', '10/0/2021', '10/32/2021',
        '2021-02-29', '2021-04-31', '2021/10-05', '2021-10-055',
        '', '   ', 'Date', '載入中…', null, undefined, 20211005, {},
    ]) {
        assert.equal(T.tcSheetDate(v), null, String(v));
    }
});

test('tcSheetNum', () => {
    assert.equal(T.tcSheetNum('7274.67'), 7274.67);
    assert.equal(T.tcSheetNum('7,274.67'), 7274.67);
    assert.equal(T.tcSheetNum('"7,274.67"'), 7274.67);
    assert.equal(T.tcSheetNum(' 7274.67 '), 7274.67);
    assert.equal(T.tcSheetNum('1,234,567.89'), 1234567.89);
    assert.equal(T.tcSheetNum(7274.67), 7274.67);
    assert.equal(T.tcSheetNum('-12.5'), -12.5);
    assert.equal(T.tcSheetNum('0'), 0);
    for (const v of ['', '   ', '#N/A', '載入中…', 'abc', '12,34', 'Infinity', null, undefined, {}, [], Infinity, NaN]) {
        assert.ok(Number.isNaN(T.tcSheetNum(v)), String(v));
    }
});

test('tcCsvCells', () => {
    assert.deepEqual(J(T.tcCsvCells('a,b,c')), ['a', 'b', 'c']);
    assert.deepEqual(J(T.tcCsvCells('DJUSSC,,,,,')), ['DJUSSC', '', '', '', '', '']);
    assert.deepEqual(J(T.tcCsvCells('2021/10/5,"7,274.67",7410.32')), ['2021/10/5', '7,274.67', '7410.32']);
    assert.deepEqual(J(T.tcCsvCells('"a""b","x,y",""""')), ['a"b', 'x,y', '"']);
    assert.deepEqual(J(T.tcCsvCells('""')), ['']);
    assert.deepEqual(J(T.tcCsvCells('a,b\r')), ['a', 'b']);
    assert.deepEqual(J(T.tcCsvCells('')), []);
    assert.deepEqual(J(T.tcCsvCells(null)), []);
    assert.deepEqual(J(T.tcCsvCells(undefined)), []);
});

test('tcIndexSheetKey', () => {
    assert.equal(T.tcIndexSheetKey('INDEXDJX:DJUSSC'), 'DJUSSC');
    assert.equal(T.tcIndexSheetKey('  indexdjx:djussc  '), 'DJUSSC');
    assert.equal(T.tcIndexSheetKey('^DJUSSC'), 'DJUSSC');
    assert.equal(T.tcIndexSheetKey('^^DJUSSC'), '^DJUSSC');
    assert.equal(T.tcIndexSheetKey('INDEXDJX:^DJUSSC'), 'DJUSSC');
    assert.equal(T.tcIndexSheetKey('A:B:^gspc'), 'GSPC');
    assert.equal(T.tcIndexSheetKey('DJUSSC'), 'DJUSSC');
    assert.equal(T.tcIndexSheetKey('^'), '');
    assert.equal(T.tcIndexSheetKey('INDEXDJX:'), '');
    assert.equal(T.tcIndexSheetKey(''), '');
    assert.equal(T.tcIndexSheetKey(null), '');
    assert.equal(T.tcIndexSheetKey(undefined), '');
});

test('tcParseIndexSheet', () => {
    // 5 blocks: DJUSSC (col 0), SOX (col 7, reordered headers), LOADING (col 13, 載入中… header),
    // BADHDR (col 14, missing Close; must stop at col 19), EMPTYBLK (col 19, 載入中… data -> 0 valid rows)
    const r1 = [
        '\uFEFFINDEXDJX:DJUSSC', '', '', '', '', '', '',
        '^SOX', '', '', '', '', '',
        'LOADING',
        'BADHDR', '', '', '', '',
        'EMPTYBLK', '', '', '', '',
    ].join(',');
    const r2 = [
        'Date', 'Open', 'High', 'Low', 'Close', 'Volume', '',
        'date', 'CLOSE', 'LOW', 'HIGH', 'OPEN', '',
        '載入中…',
        'Date', 'Open', 'High', 'Low', 'Volume',
        'Date', 'Close', 'Open', 'High', 'Low',
    ].join(',');
    const d1 = [
        '2021/10/6 下午 4:00:00', '"7,275.76"', '7406.52', '7261.98', '7399.86', '100', '',
        '10/5/2021 16:00:00', '3300', '3200', '3350', '3250', '',
        '',
        '2021-10-05', '1', '2', '1', '1',
        '2021-10-05', '載入中…', '10', '12', '9',
    ].join(',');
    const d2 = [
        '2021/10/5 下午 4:00:00', '7274.67', '7410.32', '7250.3', '7359.47', '150', '',
        '2021-10-06', '3400', '0', '3450', '3350', // bad row: low <= 0
    ].join(',');
    const d3 = [
        '2021-10-05', '7280', '7420', '7260', '7365', '200', '', // duplicate date: later row wins
        'bad-date', '3400', '3300', '3450', '3350',
    ].join(',');
    const d4 = [
        '2021-10-07', '#N/A', '7500', '7300', '7400', '100', '', // bad row: #N/A
        '2021.10.7', '3500', '3380', '3520', '3400',
    ].join(',');
    const csv = [r1, r2, d1, '', d2, d3, d4, ''].join('\r\n');
    assert.deepEqual(J(T.tcParseIndexSheet(csv)), {
        DJUSSC: [
            mk('2021-10-05', 7280, 7420, 7260, 7365),
            mk('2021-10-06', 7275.76, 7406.52, 7261.98, 7399.86),
        ],
        SOX: [
            mk('2021-10-05', 3250, 3350, 3200, 3300),
            mk('2021-10-07', 3400, 3520, 3380, 3500),
        ],
    });
    assert.deepEqual(J(T.tcParseIndexSheet('')), {});
    assert.deepEqual(J(T.tcParseIndexSheet(null)), {});
    assert.deepEqual(J(T.tcParseIndexSheet('DJUSSC\r\nDate,Open,High,Low,Close')), {});
});

test('tcParseYahooIntraday', () => {
    // Explicit epoch seconds in America/New_York (EST = UTC-5):
    // 1736951400 = 2025-01-15 14:30:00Z = 2025-01-15 09:30 EST -> local 2025-01-15
    // 1736955000 = 2025-01-15 15:30:00Z = 2025-01-15 10:30 EST -> local 2025-01-15 (close: null, skipped)
    // 1737001800 = 2025-01-16 04:30:00Z = 2025-01-15 23:30 EST -> local 2025-01-15 (UTC next day, NY still Jan 15)
    // 1737005400 = 2025-01-16 05:30:00Z = 2025-01-16 00:30 EST -> local 2025-01-16 (crossed NY midnight)
    // 1737009000 = 2025-01-16 06:30:00Z = 2025-01-16 01:30 EST -> local 2025-01-16 (low: 0, skipped)
    // 1737059400 = 2025-01-16 20:30:00Z = 2025-01-16 15:30 EST -> local 2025-01-16
    const json = {
        chart: {
            result: [{
                meta: { symbol: '^DJUSSC', exchangeTimezoneName: 'America/New_York' },
                timestamp: [1736951400, 1736955000, 1737001800, 1737005400, 1737009000, 1737059400],
                indicators: {
                    quote: [{
                        open: [100, 102, 103, 110, 111, 111],
                        high: [105, 999, 108, 112, 999, 115],
                        low: [99, 1, 98, 109, 0, 106],
                        close: [102, null, 107, 111, 112, 114],
                    }],
                    adjclose: [{ adjclose: [50, 50, 50, 50, 50, 50] }], // must be ignored
                },
            }],
        },
    };
    const res = T.tcParseYahooIntraday(json, '^DJUSSC');
    assert.equal(res.tz, 'America/New_York');
    assert.deepEqual(J(res.bars), [
        mk('2025-01-15', 100, 108, 98, 107),
        mk('2025-01-16', 110, 115, 106, 114),
    ]);
    // out-of-order timestamps still use timestamp order for open/close
    const ooo = T.tcParseYahooIntraday({
        chart: {
            result: [{
                meta: { exchangeTimezoneName: 'America/New_York' },
                timestamp: [1737059400, 1737005400],
                indicators: { quote: [{ open: [111, 110], high: [115, 112], low: [106, 109], close: [114, 111] }] },
            }],
        },
    }, '^DJUSSC');
    assert.deepEqual(J(ooo.bars), [mk('2025-01-16', 110, 115, 106, 114)]);
    // fallback tz & bad inputs
    const bad = T.tcParseYahooIntraday(null, '2330.TW');
    assert.equal(bad.tz, 'Asia/Taipei');
    assert.deepEqual(J(bad.bars), []);
});

test('tcMergeBars', () => {
    const base = [mk('2025-01-03', 3, 4, 2, 3), mk('2025-01-01', 1, 2, 1, 1)];
    const f1 = [
        mk('2025-01-02', 20, 21, 19, 20), // inside base range -> ignored
        mk('2025-01-03', 30, 31, 29, 30), // equal to base last -> ignored
        mk('2025-01-05', 50, 51, 49, 50), // after base last -> added (f1 wins over f2)
    ];
    const f2 = [
        mk('2025-01-04', 41, 42, 40, 41), // after base last & missing in f1 -> added
        mk('2025-01-05', 55, 56, 54, 55), // duplicate with f1 -> ignored
        mk('2025-01-06', 61, 62, 60, 61), // after base last -> added
    ];
    const merged = T.tcMergeBars(base, null, f1, undefined, f2);
    assert.deepEqual(J(merged), [
        mk('2025-01-01', 1, 2, 1, 1),
        mk('2025-01-03', 3, 4, 2, 3),
        mk('2025-01-04', 41, 42, 40, 41),
        mk('2025-01-05', 50, 51, 49, 50),
        mk('2025-01-06', 61, 62, 60, 61),
    ]);
    // inputs not mutated
    assert.equal(base[0].time, '2025-01-03');
    merged[0].close = 999;
    assert.equal(base[1].close, 1);
    // empty/null base: fills merge with earlier-source priority
    const noBase = T.tcMergeBars(null, [mk('2025-01-02', 10, 11, 9, 10)], [mk('2025-01-01', 5, 6, 4, 5), mk('2025-01-02', 20, 21, 19, 20)]);
    assert.deepEqual(J(noBase), [mk('2025-01-01', 5, 6, 4, 5), mk('2025-01-02', 10, 11, 9, 10)]);
    assert.deepEqual(J(T.tcMergeBars(undefined, null)), []);
});

test('tcIndexSheetUrl', () => {
    const pubCsv = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vAbc_123/pub?gid=0&single=true&output=csv';
    const pubHtml = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vAbc_123/pubhtml?gid=0&single=true';
    const pubBare = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vAbc_123/pub';
    assert.equal(T.tcIndexSheetUrl(pubCsv, '987654'), 'https://docs.google.com/spreadsheets/d/e/2PACX-1vAbc_123/pub?gid=987654&single=true&output=csv');
    assert.equal(T.tcIndexSheetUrl(pubHtml, 0), 'https://docs.google.com/spreadsheets/d/e/2PACX-1vAbc_123/pub?gid=0&single=true&output=csv');
    assert.equal(T.tcIndexSheetUrl(pubBare, '42'), 'https://docs.google.com/spreadsheets/d/e/2PACX-1vAbc_123/pub?gid=42&single=true&output=csv');
    // rejected URLs
    for (const u of [
        'http://docs.google.com/spreadsheets/d/e/2PACX-1vAbc_123/pub?output=csv',
        'https://evil.com/spreadsheets/d/e/2PACX-1vAbc_123/pub?output=csv',
        'https://docs.google.com.evil.com/spreadsheets/d/e/2PACX-1vAbc_123/pub',
        'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA/edit#gid=0',
        'https://docs.google.com/spreadsheets/d/e/bad.id/pub',
        'https://docs.google.com/spreadsheets/d/e//pub',
        'https://docs.google.com/spreadsheets/d/e/2PACX-1vAbc_123/edit',
        '', null, undefined, 123,
    ]) {
        assert.equal(T.tcIndexSheetUrl(u, '0'), '', String(u));
    }
    // rejected gids
    for (const g of ['', ' ', 'abc', '12a', '-1', '12&x=1', -1, 1.5, NaN, null, undefined]) {
        assert.equal(T.tcIndexSheetUrl(pubCsv, g), '', String(g));
    }
});

test('tcYahooLastDate: date of the last timestamp even when that bar is empty (v15.998)', () => {
    // 1737059400 = 2025-01-16 15:30 New York; 1737145800 = 2025-01-17 15:30 New York
    const json = { chart: { result: [{ meta: { symbol: 'SNDK', exchangeTimezoneName: 'America/New_York' }, timestamp: [1737059400, 1737145800],
        indicators: { quote: [{ open: [1, null], high: [2, null], low: [1, null], close: [1.5, null] }] } }] } };
    assert.equal(T.tcYahooLastDate(json, 'SNDK'), '2025-01-17');
    const bars = T.tcParseYahooChart(json, 'SNDK').bars;
    assert.equal(bars[bars.length - 1].time, '2025-01-16');   // the empty bar is dropped, so the last date is later than the last bar
    // exchange-local date: 2025-01-16 16:30 UTC is already 2025-01-17 in Taipei
    assert.equal(T.tcYahooLastDate({ chart: { result: [{ meta: { exchangeTimezoneName: 'Asia/Taipei' }, timestamp: [1737045000] }] } }, 'X'), '2025-01-17');
    assert.equal(T.tcYahooLastDate({ chart: { result: [{ meta: {}, timestamp: [] }] } }, 'X'), null);
    assert.equal(T.tcYahooLastDate(null, 'X'), null);
    assert.equal(T.tcYahooLastDate({ chart: { result: null } }, 'X'), null);
});
// ---- v15.998 同版修正：firstTrade、hideFirst ----
const dts = i => Math.floor(Date.UTC(2024, 0, 2 + i, 15) / 1000); // 15:00 UTC = 10:00 New York
const yj = (closes, divs, extra) => ({ chart: { result: [Object.assign({
    meta: Object.assign({ exchangeTimezoneName: 'America/New_York' }, extra && extra.meta),
    timestamp: closes.map((_, i) => dts(i)),
    events: divs ? { dividends: Object.fromEntries(divs.map((d, i) => ['k' + i, d])) } : undefined,
    indicators: { quote: [{ open: closes, high: closes, low: closes, close: closes }], adjclose: [{ adjclose: closes.map(c => c * 0.5) }] }
}, {})] } });

test('tcParseYahooChart: without events adjclose still applies; firstTrade in exchange tz', () => {
    const closes = [100, 100, 100];
    const r = T.tcParseYahooChart(yj(closes, null), 'X');
    near(r.bars[0].close, 50);
    assert.equal(r.firstTrade, undefined);
    const ft = Math.floor(Date.UTC(2020, 5, 15, 2) / 1000); // 02:00 UTC = 22:00 previous day New York
    const r2 = T.tcParseYahooChart(yj(closes, null, { meta: { firstTradeDate: ft } }), 'X');
    assert.equal(r2.firstTrade, '2020-06-14');
});

test('tcBuildModel hideFirst slices outputs but colours come from full data', () => {
    const closes = Array.from({ length: 400 }, (_, i) => 100 + 20 * Math.sin(i / 15) + i * 0.1);
    const daily = series(closes);
    const full = T.tcBuildModel(daily, 'D', 'M');
    const m = T.tcBuildModel(daily, 'D', 'M', { hideFirst: 150 });
    const n = 400, h = 150;
    ['bars', 'times', 'states', 'ema20', 'sma20', 'ema60', 'sma60', 'ema120', 'sma120', 'bd', 'atrx', 'dk20', 'dk60', 'dk120', 'risk'].forEach(k => {
        assert.equal(m[k].length, n - h, k);
        assert.deepEqual(J(m[k]), J(full[k].slice(h)), k);
    });
    assert.equal(m.times[0], day(h));
    assert.equal(m.hidden, h); assert.equal(m.total, n);
    assert.equal(full.hidden, 0); assert.equal(full.total, n);
    assert.deepEqual(J(m.dots), J(full.dots.map(d => Object.assign({}, d, { index: d.index - h })).filter(d => d.index >= 0)));
    assert.deepEqual(J(m.change), J(full.change)); assert.equal(m.lastTime, full.lastTime);
    // a dot falling inside the hidden part is dropped
    const m2 = T.tcBuildModel(daily, 'D', 'M', { hideFirst: 290 });
    assert.ok(m2.dots.every(d => d.index >= 0 && d.index < 110));
    assert.ok(m2.dots.length < full.dots.length);
    // not applied when fewer than 100 bars would remain
    const m3 = T.tcBuildModel(daily, 'D', 'M', { hideFirst: 301 });
    assert.equal(m3.hidden, 0); assert.equal(m3.bars.length, n);
});

test('tcPickZhName: Chinese name of the exact symbol only', () => {
    const json = { quotes: [
        { symbol: '2317.T', shortname: 'SYSTENA CORPORATION', longname: 'Systena Corporation' },
        { symbol: '2317.TW', shortname: 'HON HAI PRECISION INDUSTRY', longname: '鴻海' },
        { symbol: '2317.HK', shortname: "VEDAN INT'L", longname: '味丹國際' },
    ] };
    assert.equal(T.tcPickZhName(json, '2317.TW'), '鴻海');
    assert.equal(T.tcPickZhName(json, '2317.tw'), '鴻海');            // case-insensitive
    assert.equal(T.tcPickZhName(json, '2317.T'), '');                 // no Chinese name: do not fall back to English
    assert.equal(T.tcPickZhName(json, '2330.TW'), '');                // symbol not in the response
    // longname English, shortname Chinese -> shortname
    assert.equal(T.tcPickZhName({ quotes: [{ symbol: '00878.TW', longname: 'Cathay ETF', shortname: '國泰永續高股息' }] }, '00878.TW'), '國泰永續高股息');
    // trimmed and capped at 30 characters
    assert.equal(T.tcPickZhName({ quotes: [{ symbol: '6488.TWO', longname: '  環球晶  ' }] }, '6488.TWO'), '環球晶');
    assert.equal(T.tcPickZhName({ quotes: [{ symbol: 'X.TW', longname: '字'.repeat(50) }] }, 'X.TW').length, 30);
    // malformed input never throws
    for (const bad of [null, undefined, {}, { quotes: null }, { quotes: 'x' }, { quotes: [null, 1, { symbol: null }] }, []]) assert.equal(T.tcPickZhName(bad, '2330.TW'), '');
    assert.equal(T.tcPickZhName(json, ''), '');
    assert.equal(T.tcPickZhName(json, null), '');
});
