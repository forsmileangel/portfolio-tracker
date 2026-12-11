const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'portfolio-tracker-v15.html'), 'utf8');
const from = html.indexOf('// #region Dividend Core BEGIN (pure)');
const to = html.indexOf('// #endregion Dividend Core END');
assert.ok(from >= 0 && to > from, 'Dividend Core block found');
const ctx = vm.createContext({});
vm.runInContext(html.slice(from, to), ctx);
const { dvIsDividend, dvNetPerShare, dvPlan, dvApply, dvRecord, dvReverse, dvSummarize, dvLooksUnapplied } = ctx;

const plain = x => JSON.parse(JSON.stringify(x));
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-8, `${m || ''} ${a} vs ${b}`);
// 範例：A 10股@100(2026-01-01)、B 20股@50(2026-03-01)、C 10股@80(2026-06-01)
// exDate 2026-05-01、每股 2、稅 0 → A、B 適用（30 股），C 不適用
// totalQty=40；before = 1000+1000+800 = 2800；netTotal = 2*30 = 60；after = 2740；avgBefore=70；avgAfter=68.5
const mk = () => [
    { qty: 10, cost: 100, date: '2026-01-01T01:00:00.000Z', tag: 'A' },
    { qty: 20, cost: 50, date: '2026-03-01T01:00:00.000Z', tag: 'B' },
    { qty: 10, cost: 80, date: '2026-06-01T01:00:00.000Z', tag: 'C' }
];
const O = { exDate: '2026-05-01', gross: 2, taxPct: 0, includeAll: false };
const wavg = lots => lots.reduce((s, l) => s + l.qty * l.cost, 0) / lots.reduce((s, l) => s + l.qty, 0);

test('dvIsDividend', () => {
    assert.equal(dvIsDividend({ type: 'dividend' }), true);
    assert.equal(dvIsDividend({ type: 'sell' }), false);
    assert.equal(dvIsDividend(null), false);
});

test('dvNetPerShare', () => {
    assert.equal(dvNetPerShare(7.5149, 30), 5.26043);
    assert.equal(dvNetPerShare(2, ''), 2);
    assert.equal(dvNetPerShare(2, null), 2);
    assert.equal(dvNetPerShare(2), 2);
    for (const g of [0, -1, NaN, '', null, undefined]) assert.equal(dvNetPerShare(g, 0), null);
    assert.equal(dvNetPerShare(2, 100), null);
    assert.equal(dvNetPerShare(2, -1), null);
    assert.equal(dvNetPerShare(2, NaN), null);
    assert.equal(dvNetPerShare(2, 99.5), 0.01);
});

test('dvPlan totals on 3-lot example', () => {
    const p = dvPlan(mk(), O);
    assert.equal(p.ok, true);
    assert.equal(p.reason, null);
    assert.equal(p.netPerShare, 2);
    assert.deepEqual(plain(p.eligible.map(l => l.index)), [0, 1]);
    assert.deepEqual(plain(p.excluded.map(l => l.index)), [2]);
    assert.equal(p.eligibleQty, 30);
    assert.equal(p.totalQty, 40);
    assert.equal(p.netTotal, 60);
    assert.equal(p.totalCostBefore, 2800);
    assert.equal(p.totalCostAfter, 2740);
    assert.equal(p.avgBefore, 70);
    assert.equal(p.avgAfter, 68.5);
});

test('dvPlan date eligibility', () => {
    const lots = [
        { qty: 1, cost: 10, date: '2026-04-30T23:00:00.000Z' },
        { qty: 1, cost: 10, date: '2026-05-01T00:00:00.000Z' },
        { qty: 1, cost: 10, date: '2026-05-02T00:00:00.000Z' },
        { qty: 1, cost: 10 },
        { qty: 1, cost: 10, date: '' }
    ];
    const p = dvPlan(lots, O);
    assert.deepEqual(plain(p.eligible.map(l => l.index)), [0]);
    assert.deepEqual(plain(p.excluded.map(l => l.index)), [1, 2, 3, 4]);
    const all = dvPlan(lots, Object.assign({}, O, { includeAll: true }));
    assert.deepEqual(plain(all.eligible.map(l => l.index)), [0, 1, 2, 3, 4]);
    assert.equal(all.excluded.length, 0);
});

test('dvPlan legacy fields and zero-qty lots', () => {
    const lots = [
        { quantity: 5, costPrice: 20, date: '2026-01-01T00:00:00.000Z' },
        { qty: 0, cost: 1, date: '2026-01-01T00:00:00.000Z' },
        { qty: 0.0000005, cost: 1, date: '2026-01-01T00:00:00.000Z' },
        { qty: NaN, cost: 1, date: '2026-01-01T00:00:00.000Z' }
    ];
    const p = dvPlan(lots, O);
    assert.equal(p.ok, true);
    assert.equal(p.totalQty, 5);
    assert.equal(p.eligible.length, 1);
    assert.equal(p.excluded.length, 0);
    assert.deepEqual(JSON.parse(JSON.stringify(p.eligible[0])), { index: 0, qty: 5, cost: 20, date: '2026-01-01T00:00:00.000Z' });
});

test('dvPlan reasons and precedence', () => {
    const lots = mk();
    assert.equal(dvPlan([], O).reason, 'no_lots');
    assert.equal(dvPlan(null, O).reason, 'no_lots');
    assert.equal(dvPlan([{ qty: 0, cost: 1 }], O).reason, 'no_lots');
    // no_lots 優先於 bad_date / bad_amount
    assert.equal(dvPlan([], { exDate: 'x', gross: -1 }).reason, 'no_lots');
    // bad_date 優先於 bad_amount
    assert.equal(dvPlan(lots, { exDate: '2026-5-1', gross: -1 }).reason, 'bad_date');
    assert.equal(dvPlan(lots, { exDate: '', gross: 2 }).reason, 'bad_date');
    // bad_amount 優先於 no_eligible
    assert.equal(dvPlan(lots, { exDate: '2020-01-01', gross: 0 }).reason, 'bad_amount');
    assert.equal(dvPlan(lots, Object.assign({}, O, { taxPct: 100 })).reason, 'bad_amount');
    // no_eligible 優先於 cost_too_low
    const none = dvPlan(lots, { exDate: '2020-01-01', gross: 1000 });
    assert.equal(none.reason, 'no_eligible');
    assert.equal(none.ok, false);
    assert.equal(none.eligibleQty, 0);
    assert.equal(none.netTotal, 0);
    // cost_too_low：cost 50 的批次扣 50 → 0
    const low = dvPlan(lots, { exDate: '2026-05-01', gross: 50, taxPct: 0 });
    assert.equal(low.reason, 'cost_too_low');
    assert.equal(low.ok, false);
    assert.equal(low.totalCostBefore, 2800);
    assert.equal(low.netTotal, 1500);
    assert.throws(() => dvApply(lots, low), /dividend plan not ok/);
});

test('dvPlan not ok still fills computable numbers', () => {
    const p = dvPlan(mk(), { exDate: 'bad', gross: 2 });
    assert.equal(p.ok, false);
    assert.equal(p.totalQty, 40);
    assert.equal(p.totalCostBefore, 2800);
    assert.equal(p.avgBefore, 70);
    assert.equal(p.netPerShare, 2);
    assert.equal(p.eligibleQty, null);
    assert.equal(p.netTotal, null);
    assert.equal(p.avgAfter, null);
    const q = dvPlan(mk(), { exDate: '2026-05-01', gross: -1 });
    assert.equal(q.netPerShare, null);
    assert.equal(q.eligibleQty, 30);
    assert.equal(q.netTotal, null);
});

test('dvPlan does not mutate input', () => {
    const lots = mk();
    const snap = JSON.stringify(lots);
    dvPlan(lots, O);
    assert.equal(JSON.stringify(lots), snap);
});

test('dvApply', () => {
    const lots = mk();
    const snap = JSON.stringify(lots);
    const p = dvPlan(lots, O);
    const out = dvApply(lots, p);
    assert.equal(JSON.stringify(lots), snap, 'input untouched');
    assert.notEqual(out, lots);
    assert.equal(out.length, 3);
    assert.deepEqual(plain(out.map(l => l.tag)), ['A', 'B', 'C']);
    assert.deepEqual(plain(out.map(l => l.cost)), [98, 48, 80]);
    assert.deepEqual(plain(out.map(l => l.date)), lots.map(l => l.date));
    assert.deepEqual(plain(out.map(l => l.qty)), [10, 20, 10]);
    assert.notEqual(out[2], lots[2]);
    near(wavg(out), p.avgAfter);
    assert.throws(() => dvApply(lots, { ok: false }), /dividend plan not ok/);
    assert.throws(() => dvApply(lots, null), /dividend plan not ok/);
});

test('dvApply legacy costPrice field', () => {
    const lots = [{ quantity: 5, costPrice: 20, date: '2026-01-01T00:00:00.000Z' }];
    const out = dvApply(lots, dvPlan(lots, O));
    assert.equal(out[0].costPrice, 18);
    assert.equal('cost' in out[0], false);
    assert.equal(out[0].quantity, 5);
});

test('dvRecord shape', () => {
    const lots = mk();
    const o = Object.assign({}, O, { gross: 2.5, taxPct: 30, note: '  Q1  ' });
    const p = dvPlan(lots, o);
    const r = dvRecord({ symbol: 'AAPL', market: '' }, p, o, { id: 123, createdAt: '2026-12-11T00:00:00.000Z' });
    assert.deepEqual(JSON.parse(JSON.stringify(r)), {
        id: 123, type: 'dividend', symbol: 'AAPL', market: 'US', qty: 30, price: 1.75,
        date: '2026-05-01T12:00:00.000Z', realizedPL: 0,
        lotsConsumed: [
            { qty: 10, cost: 100, date: lots[0].date },
            { qty: 20, cost: 50, date: lots[1].date }
        ],
        dividend: { exDate: '2026-05-01', grossPerShare: 2.5, taxPct: 30, netPerShare: 1.75, netTotal: 52.5,
            includeAll: false, note: 'Q1', createdAt: '2026-12-11T00:00:00.000Z' }
    });
    assert.ok(Object.is(r.realizedPL, 0));
    for (const v of [r.qty, r.price, r.realizedPL, ...r.lotsConsumed.flatMap(l => [l.qty, l.cost])]) {
        assert.equal(typeof v, 'number');
        assert.ok(Number.isFinite(v));
    }
    const r2 = dvRecord({ symbol: 'X', market: 'TW' }, p, { exDate: '2026-05-01', gross: 2 }, { id: 1, createdAt: 'c' });
    assert.equal(r2.market, 'TW');
    assert.equal(r2.dividend.taxPct, 0);
    assert.equal(r2.dividend.note, '');
});

function applied() {
    const lots = mk();
    const p = dvPlan(lots, O);
    const rec = dvRecord({ symbol: 'S', market: 'US' }, p, O, { id: 1, createdAt: 'c' });
    return { lots, p, rec, after: dvApply(lots, p) };
}

test('dvReverse restores original costs', () => {
    const { lots, rec, after } = applied();
    const snap = JSON.stringify(after);
    const r = dvReverse(after, rec);
    assert.equal(JSON.stringify(after), snap, 'input untouched');
    r.lots.forEach((l, i) => near(l.cost, lots[i].cost, 'lot ' + i));
    assert.equal(r.restoredQty, 30);
    assert.equal(r.missingQty, 0);
});

test('dvReverse after partial sell', () => {
    const { rec, after } = applied();
    after[0].qty = 4; // A 賣掉 6 股
    const r = dvReverse(after, rec);
    assert.equal(r.restoredQty, 24);
    assert.equal(r.missingQty, 6);
    assert.equal(r.lots[0].cost, 100);
});

test('dvReverse after eligible lot gone', () => {
    const { rec, after } = applied();
    after.splice(1, 1); // B 賣光
    const r = dvReverse(after, rec);
    assert.equal(r.restoredQty, 10);
    assert.equal(r.missingQty, 20);
    assert.equal(r.lots[0].cost, 100);
    assert.equal(r.lots[1].cost, 80);
});

test('dvReverse: date changed lot untouched, later-bought lot untouched', () => {
    const { rec, after } = applied();
    after[0].date = '2026-01-02T00:00:00.000Z'; // 手動改日期
    after.push({ qty: 5, cost: 70, date: '2026-09-01T00:00:00.000Z' }); // 後來買的
    const r = dvReverse(after, rec);
    assert.equal(r.lots[0].cost, 98);
    assert.equal(r.lots[1].cost, 50);
    assert.equal(r.lots[2].cost, 80);
    assert.equal(r.lots[3].cost, 70);
    assert.equal(r.restoredQty, 20);
    assert.equal(r.missingQty, 10);
});

test('dvReverse non-dividend / bad price -> no change', () => {
    const { rec, after } = applied();
    const sell = { type: 'sell', qty: 1, price: 5, lotsConsumed: rec.lotsConsumed };
    let r = dvReverse(after, sell);
    assert.deepEqual(plain(r), { lots: plain(after), restoredQty: 0, missingQty: 0 });
    assert.notEqual(r.lots, after);
    for (const price of [0, -1, NaN, '2', null]) {
        r = dvReverse(after, Object.assign({}, rec, { price }));
        assert.deepEqual(plain(r.lots), plain(after));
        assert.equal(r.restoredQty, 0);
        assert.equal(r.missingQty, 0);
    }
});

test('apply -> reverse -> apply equals first apply', () => {
    const { lots, p, rec, after } = applied();
    const back = dvReverse(after, rec).lots;
    const again = dvApply(back, dvPlan(back, O));
    assert.deepEqual(JSON.parse(JSON.stringify(again)), JSON.parse(JSON.stringify(after)));
    assert.equal(p.ok, true);
    assert.deepEqual(plain(back.map(l => l.cost)), lots.map(l => l.cost));
});

test('dvSummarize', () => {
    const d1 = { type: 'dividend', symbol: 'AAPL', market: 'US', qty: 30, price: 2, dividend: { netTotal: 60 } };
    const d2 = { type: 'dividend', symbol: 'AAPL', market: 'US', qty: 10, price: 1.5 }; // 無 dividend 物件 → qty*price
    const d3 = { type: 'dividend', symbol: '2330', market: 'TW', qty: 1000, price: 3, dividend: { netTotal: 3000 } };
    const s1 = { type: 'sell', symbol: 'AAPL', market: 'US', qty: 5, price: 200, realizedPL: 10 };
    const legacy = { symbol: 'AAPL', qty: 1, price: 1 };
    const res = dvSummarize([s1, d1, legacy, d2, d3]);
    assert.equal(res.records.length, 3);
    assert.equal(res.records[0], d1);
    assert.equal(res.records[1], d2);
    assert.equal(res.records[2], d3);
    assert.deepEqual(JSON.parse(JSON.stringify(res.bySymbol)), {
        AAPL: { symbol: 'AAPL', market: 'US', count: 2, netTotal: 75 },
        '2330': { symbol: '2330', market: 'TW', count: 1, netTotal: 3000 }
    });
    for (const bad of [null, undefined, {}, 'x']) {
        const e = dvSummarize(bad);
        assert.deepEqual(JSON.parse(JSON.stringify(e)), { records: [], bySymbol: {} });
    }
});

test('dvNetPerShare: amount that rounds to 0 is invalid', () => {
    assert.equal(dvNetPerShare(1e-9, 0), null);
    assert.equal(dvNetPerShare(1e-7, 99.9), null);
    assert.equal(dvPlan(mk(), { exDate: '2026-05-01', gross: 1e-9, taxPct: 0 }).reason, 'bad_amount');
});

test('dvReverse: dateless lots adjusted under includeAll are restored', () => {
    const lots = [{ qty: 10, cost: 100 }, { qty: 5, cost: 80, date: '' }, { qty: 10, cost: 60, date: '2026-03-01T01:00:00.000Z' }];
    const opts = { exDate: '2026-05-01', gross: 2, taxPct: 0, includeAll: true };
    const plan = dvPlan(lots, opts);
    assert.equal(plan.ok, true);
    const after = dvApply(lots, plan);
    const rec = dvRecord({ symbol: 'X', market: 'US' }, plan, opts, { id: 1, createdAt: '2026-05-02T00:00:00.000Z' });
    const rev = dvReverse(after, rec);
    assert.deepEqual(plain(rev.lots.map(l => l.cost)), [100, 80, 60]);
    near(rev.restoredQty, 25); near(rev.missingQty, 0);
    // 紀錄裡沒有無日期批次時，目前無日期的批次不動
    const dated = dvPlan(mk(), O);
    const rec2 = dvRecord({ symbol: 'X', market: 'US' }, dated, O, { id: 2, createdAt: '2026-05-02T00:00:00.000Z' });
    const cur = dvApply(mk(), dated).concat([{ qty: 3, cost: 9 }]);
    assert.equal(dvReverse(cur, rec2).lots[3].cost, 9);
});

test('dvPlan: cost that would round to 0 is refused', () => {
    const p = dvPlan([{ qty: 10, cost: 1.000000004, date: '2026-01-01T01:00:00.000Z' }], { exDate: '2026-05-01', gross: 1, taxPct: 0 });
    assert.equal(p.reason, 'cost_too_low');
});

test('dvReverse: broken or emptied lots are left alone', () => {
    const rec = { type: 'dividend', qty: 20, price: 2, lotsConsumed: [{ qty: 10, cost: 50, date: 'd1' }, { qty: 10, cost: 60, date: 'd2' }] };
    const rev = dvReverse([{ qty: 10, date: 'd1' }, { qty: 0, cost: 58, date: 'd2' }, { qty: 4, cost: 58, date: 'd2' }], rec);
    assert.equal(rev.lots[0].cost, undefined); assert.equal(rev.lots[0].costPrice, undefined);
    assert.equal(rev.lots[1].cost, 58);
    assert.equal(rev.lots[2].cost, 60);
    near(rev.restoredQty, 4); near(rev.missingQty, 16);
});

test('dvReverse: a later lot that shares the date string is not over-restored', () => {
    const rec = { type: 'dividend', qty: 10, price: 2, lotsConsumed: [{ qty: 10, cost: 100, date: '2026-01-01' }] };
    const a = dvReverse([{ qty: 10, cost: 98, date: '2026-01-01' }, { qty: 15, cost: 70, date: '2026-01-01' }], rec);
    assert.deepEqual(plain(a.lots.map(l => l.cost)), [100, 70]);
    near(a.restoredQty, 10); near(a.missingQty, 0);
    const b = dvReverse([{ qty: 15, cost: 70, date: '2026-01-01' }, { qty: 6, cost: 98, date: '2026-01-01' }], rec);
    assert.deepEqual(plain(b.lots.map(l => l.cost)), [70, 100]);
    near(b.restoredQty, 6); near(b.missingQty, 4);
    assert.equal(dvNetPerShare(1e305, 0), null);
});

test('dvLooksUnapplied', () => {
    const { lots, rec, after } = applied();
    // 已套用（成本已扣）→ false
    assert.equal(dvLooksUnapplied(after, rec), false);
    // 批次仍是套用前成本（例如被舊資料蓋回）→ true；C 批次日期不在紀錄內，不影響
    assert.equal(dvLooksUnapplied(lots, rec), true);
    // 舊欄位 quantity／costPrice 也認得
    assert.equal(dvLooksUnapplied(lots.map(l => ({ quantity: l.qty, costPrice: l.cost, date: l.date })), rec), true);
    // 混合：A 已扣、B 沒扣 → false
    const mixed = plain(lots); mixed[0].cost = after[0].cost;
    assert.equal(dvLooksUnapplied(mixed, rec), false);
    // 日期都對不上 → false
    assert.equal(dvLooksUnapplied([{ qty: 10, cost: 100, date: '2025-01-01T00:00:00.000Z' }], rec), false);
    // 對上的批次 qty 為 0 或成本壞掉 → 不算對上 → false
    assert.equal(dvLooksUnapplied([{ qty: 0, cost: 100, date: lots[0].date }, { qty: 20, date: lots[1].date }], rec), false);
    // 壞輸入 → false
    for (const [l, r] of [[null, rec], [lots, null], [lots, {}], [lots, { lotsConsumed: 'x' }], ['x', rec], [[null, 1, 'a'], rec],
            [lots, { lotsConsumed: [null, 1, { date: lots[0].date, cost: 'abc' }] }]]) {
        assert.equal(dvLooksUnapplied(l, r), false);
    }
});
