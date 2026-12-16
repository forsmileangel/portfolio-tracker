const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'portfolio-tracker-v15.html'), 'utf8');
const from = html.indexOf('// #region Leverage Core BEGIN (pure)');
const to = html.indexOf('// #endregion Leverage Core END');
assert.ok(from >= 0 && to > from, 'Leverage Core block found');
const ctx = vm.createContext({});
vm.runInContext(html.slice(from, to) + '\nthis.levFactorOf = levFactorOf; this.levPortfolio = levPortfolio; this.levSimulate = levSimulate; this.levSimCurve = levSimCurve; this.levSimToTarget = levSimToTarget;', ctx);
const { levFactorOf, levPortfolio, levSimulate, levSimCurve, levSimToTarget } = ctx;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`);

test('levFactorOf', () => {
    assert.equal(levFactorOf('AAPL', 'AAPL', false, 'US'), 1);
    assert.equal(levFactorOf('TSMX', 'TSMX', true, 'US'), 2);
    assert.equal(levFactorOf('7709', '7709.HK', true, 'HK'), 2);
    assert.equal(levFactorOf('SOXL', 'SOXL', false, 'US'), 3);
    assert.equal(levFactorOf('00675L', '00675L.TW', false, 'TW'), 2);
    assert.equal(levFactorOf('00631L.TW', '00631L.TW', false, 'TW'), 2);
    assert.equal(levFactorOf('2330', '2330.TW', false, 'TW'), 1);
    assert.equal(levFactorOf('00632R', '00632R.TW', false, 'TW'), 1);
    assert.equal(levFactorOf('NVDL', 'NVDL', false, 'US'), 1);   // 只靠呼叫端傳入的旗標
    assert.equal(levFactorOf(null, null, false, 'US'), 1);
});

test('levPortfolio: all 1x = 1', () => {
    const r = levPortfolio([{ symbol: 'A', valueTWD: 100, factor: 1 }], 50);
    near(r.ratio, 1); near(r.leveragedPct, 0); assert.equal(r.members.length, 0);
});

test('levPortfolio: half in 2x = 1.5', () => {
    const r = levPortfolio([{ symbol: 'A', valueTWD: 100, factor: 1 }, { symbol: 'B', valueTWD: 100, factor: 2 }], 0);
    near(r.ratio, 1.5); near(r.leveragedPct, 50);
    assert.equal(r.members[0].symbol, 'B'); near(r.members[0].pct, 50);
});

test('levPortfolio: cash and crypto count as 1x', () => {
    const r = levPortfolio([
        { symbol: 'L2', valueTWD: 300, factor: 2 }, { symbol: 'L3', valueTWD: 100, factor: 3 }, { symbol: 'S', valueTWD: 200, factor: 1 }
    ], 400);
    near(r.ratio, 1.5); near(r.leveragedPct, 40);
    assert.deepEqual(Array.from(r.members, m => m.symbol), ['L2', 'L3']);
});

test('levPortfolio: empty / bad input', () => {
    assert.equal(levPortfolio([], 0), null);
    assert.equal(levPortfolio(null, NaN), null);
    const r = levPortfolio([{ symbol: 'X', valueTWD: NaN, factor: 2 }, { symbol: 'Y', valueTWD: 10 }], -5);
    near(r.ratio, 1);
});

test('levPortfolio: debt uses net worth', () => {
    const items = [{ symbol: 'A', valueTWD: 100, factor: 1 }, { symbol: 'B', valueTWD: 100, factor: 2 }];
    const r = levPortfolio(items, 0, 100);   // 曝險 300、總資產 200、淨值 100
    near(r.ratio, 1.5); near(r.ratioNet, 3); near(r.debtTWD, 100);
    near(levPortfolio(items, 0).ratioNet, 1.5);
    near(levPortfolio(items, 0, -9).ratioNet, 1.5);
    assert.equal(levPortfolio(items, 0, 200).ratioNet, null);
    assert.equal(levPortfolio(items, 0, 999).ratioNet, null);
});

// ── 槓桿模擬 ──
const SIM_IN = {
    positions: [{ symbol: 'A', valueTWD: 100, factor: 1 }, { symbol: 'B', valueTWD: 100, factor: 2 }],
    cashLikeTWD: 0, debtTWD: 0
};
const SIM_IN_CASH = {
    positions: [{ symbol: 'A', valueTWD: 100, factor: 1 }, { symbol: 'B', valueTWD: 100, factor: 2 }],
    cashLikeTWD: 100, debtTWD: 50
};

test('levSimulate: before matches levPortfolio, no params => after == before', () => {
    const r = levSimulate(SIM_IN_CASH, {});
    const lp = levPortfolio(SIM_IN_CASH.positions, 100, 50);
    near(r.before.ratio, lp.ratio); near(r.before.ratioNet, lp.ratioNet);
    near(r.before.leveragedPct, lp.leveragedPct); near(r.before.debtTWD, 50);
    for (const k of ['stockTWD', 'cashLikeTWD', 'totalTWD', 'debtTWD', 'netTWD', 'exposureTWD', 'ratio', 'ratioNet', 'leveragedPct']) near(r.after[k], r.before[k]);
    assert.equal(r.cashShort, false);
    near(levSimulate(SIM_IN_CASH, { movePct: 0 }).after.ratio, r.before.ratio);
});

test('levSimulate: all 1x ratio stays 1 after any move', () => {
    const inp = { positions: [{ symbol: 'A', valueTWD: 100, factor: 1 }, { symbol: 'C', valueTWD: 50, factor: 1 }], cashLikeTWD: 0 };
    for (const m of [-50, 30, 100]) near(levSimulate(inp, { movePct: m }).after.ratio, 1);
});

test('levSimulate: half 2x +50% => 550/350', () => {
    const r = levSimulate(SIM_IN, { movePct: 50 });
    near(r.positions[0].afterTWD, 150); near(r.positions[1].afterTWD, 200);
    near(r.after.totalTWD, 350); near(r.after.exposureTWD, 550); near(r.after.ratio, 550 / 350);
    near(r.after.leveragedPct, 200 / 350 * 100);
});

test('levSimulate: 2x position floors at 0 on -60%', () => {
    const r = levSimulate(SIM_IN, { movePct: -60 });
    near(r.positions[0].afterTWD, 40); assert.equal(r.positions[1].afterTWD, 0);
    near(r.after.totalTWD, 40); near(r.after.ratio, 1);
    assert.ok(r.after.totalTWD >= 0 && r.after.exposureTWD >= 0);
});

test('levSimulate: foreign positions follow fxPct', () => {
    const inp = { positions: [{ symbol: 'U', valueTWD: 100, factor: 1, isForeign: true }, { symbol: 'T', valueTWD: 100, factor: 1 }], cashLikeTWD: 0 };
    const r = levSimulate(inp, { fxPct: 10 });
    near(r.positions[0].afterTWD, 110); near(r.positions[1].afterTWD, 100);
    const r2 = levSimulate(inp, { movePct: 10, fxPct: -10 });
    near(r2.positions[0].afterTWD, 100 * 1.1 * 0.9);
});

test('levSimulate: buy / sell / borrow / cash delta', () => {
    // 買進 100 的 3 倍部位，現金 200 -> 100
    let r = levSimulate({ positions: [{ symbol: 'A', valueTWD: 100, factor: 1 }], cashLikeTWD: 200 }, { buyTWD: 100, buyFactor: 3 });
    near(r.after.cashLikeTWD, 100); near(r.after.totalTWD, 300); near(r.after.exposureTWD, 100 + 300 + 100);
    assert.equal(r.cashShort, false);
    assert.equal(r.positions[r.positions.length - 1].symbol, '(新買進)');
    near(r.positions[r.positions.length - 1].factor, 3);
    // 賣出 50% 的槓桿部位：B 100 -> 50，現金 +50，曝險 = 100 + 100 + 50
    r = levSimulate(SIM_IN, { sellLevPct: 50 });
    near(r.positions[1].afterTWD, 50); near(r.positions[0].afterTWD, 100);
    near(r.after.cashLikeTWD, 50); near(r.after.totalTWD, 200); near(r.after.exposureTWD, 100 + 100 + 50);
    // 賣出在漲跌之後：+50% 後 B=200，賣 100% => 現金 200
    r = levSimulate(SIM_IN, { movePct: 50, sellLevPct: 100 });
    near(r.after.cashLikeTWD, 200); near(r.after.ratio, 1);
    // 借款 100：負債 +100、現金 +100，總資產 +100、淨值不變
    r = levSimulate(SIM_IN, { borrowTWD: 100 });
    near(r.after.debtTWD, 100); near(r.after.cashLikeTWD, 100); near(r.after.totalTWD, 300); near(r.after.netTWD, 200);
    // 還款不會還到負債以下
    r = levSimulate({ positions: [], cashLikeTWD: 500, debtTWD: 100 }, { borrowTWD: -300 });
    near(r.after.debtTWD, 0); near(r.after.cashLikeTWD, 400);
    // 存入／提出
    r = levSimulate(SIM_IN, { cashDeltaTWD: 100 });
    near(r.after.cashLikeTWD, 100); near(r.after.totalTWD, 300);
    r = levSimulate({ positions: [], cashLikeTWD: 300 }, { cashDeltaTWD: -100 });
    near(r.after.cashLikeTWD, 200);
});

test('levSimulate: cashShort when cash is not enough', () => {
    let r = levSimulate({ positions: [{ symbol: 'A', valueTWD: 100, factor: 1 }], cashLikeTWD: 50 }, { buyTWD: 80, buyFactor: 2 });
    assert.equal(r.cashShort, true); near(r.after.cashLikeTWD, -30);
    r = levSimulate({ positions: [], cashLikeTWD: 50 }, { cashDeltaTWD: -80 });
    assert.equal(r.cashShort, true);
});

test('levSimulate: ratioNet is null when net <= 0', () => {
    let r = levSimulate(SIM_IN, { borrowTWD: 0 });
    assert.equal(r.after.ratioNet === null || Number.isFinite(r.after.ratioNet), true);
    r = levSimulate({ positions: SIM_IN.positions, cashLikeTWD: 0, debtTWD: 200 }, {});
    assert.equal(r.before.ratioNet, null); assert.equal(r.after.ratioNet, null); near(r.after.ratio, 1.5);
    r = levSimulate({ positions: SIM_IN.positions, cashLikeTWD: 0, debtTWD: 150 }, { movePct: -20 });   // 總資產 120 + ... 淨值 < 0
    assert.equal(r.after.ratioNet, null);
});

test('levSimulate: moveBySymbol / factorBySymbol override', () => {
    const r = levSimulate(SIM_IN, { movePct: 10, moveBySymbol: { A: -50 } });
    near(r.positions[0].afterTWD, 50); near(r.positions[1].afterTWD, 120); near(r.positions[0].movePct, -50);
    const r2 = levSimulate(SIM_IN, { movePct: 10, factorBySymbol: { A: 3 } });
    near(r2.positions[0].afterTWD, 130); near(r2.positions[0].factor, 3); near(r2.positions[0].beforeFactor, 1);
    near(r2.before.ratio, 1.5);   // before 用原本倍數
    // 賣出以「覆寫後」倍數判斷是否槓桿部位
    const r3 = levSimulate(SIM_IN, { factorBySymbol: { A: 2 }, sellLevPct: 100 });
    near(r3.after.cashLikeTWD, 200);
    // 空字串或 null 視為沒填
    const r4 = levSimulate(SIM_IN, { movePct: 10, moveBySymbol: { A: '' , B: null }, factorBySymbol: { A: 0 } });
    near(r4.positions[0].afterTWD, 110); near(r4.positions[1].afterTWD, 120);
});

test('levSimCurve: length, pct=0 equals before, ignores moveBySymbol', () => {
    const pcts = []; for (let p = -80; p <= 150; p += 5) pcts.push(p);
    const c = levSimCurve(SIM_IN_CASH, { moveBySymbol: { A: 99 }, buyTWD: 50, buyFactor: 2 }, pcts);
    assert.equal(c.length, pcts.length);
    const z = c.find(x => x.pct === 0);
    const b = levSimulate(SIM_IN_CASH, { buyTWD: 50, buyFactor: 2 }).after;
    near(z.ratio, b.ratio); near(z.ratioNet, b.ratioNet); near(z.totalTWD, b.totalTWD); near(z.netTWD, b.netTWD);
    const plain = levSimCurve(SIM_IN_CASH, {}, [0]);
    near(plain[0].ratio, levSimulate(SIM_IN_CASH, {}).before.ratio);
    assert.equal(levSimCurve(SIM_IN, {}, null).length, 0);
    assert.equal(levSimCurve(SIM_IN, {}, [NaN, 10, 'x']).length, 1);
});

test('levSimToTarget: result puts ratio back on target', () => {
    // 槓桿太高：全是 2 倍部位 + 一些現金，賣出 S 後 ratio = target
    const hi = { positions: [{ symbol: 'L', valueTWD: 300, factor: 2 }, { symbol: 'S', valueTWD: 100, factor: 1 }], cashLikeTWD: 100, debtTWD: 100 };
    const a = levSimulate(hi, { movePct: 10 }).after;
    for (const useNet of [false, true]) {
        const cur = useNet ? a.ratioNet : a.ratio;
        const target = cur - 0.2;
        const t = levSimToTarget(a, target, useNet);
        assert.equal(t.action, 'sell');
        const back = levSimulate(hi, { movePct: 10, sellLevPct: t.amountTWD / a.levValueTWD * 100 }).after;
        near(useNet ? back.ratioNet : back.ratio, target);
    }
    // 槓桿太低：用現金買 X 的 2 倍部位
    const lo = { positions: [{ symbol: 'S', valueTWD: 100, factor: 1 }], cashLikeTWD: 200, debtTWD: 0 };
    const b = levSimulate(lo, {}).after;
    const t2 = levSimToTarget(b, 1.3, false);
    assert.equal(t2.action, 'buy');
    near(levSimulate(lo, { buyTWD: t2.amountTWD, buyFactor: 2 }).after.ratio, 1.3);
    // 已在目標
    assert.equal(levSimToTarget(b, b.ratio, false).action, 'none');
    // 做不到：現金不夠、槓桿部位不夠賣、淨值 <= 0、目標無效
    assert.equal(levSimToTarget(b, 3, false), null);
    assert.equal(levSimToTarget(b, 0.5, false), null);
    const t3 = levSimToTarget(levSimulate(SIM_IN, {}).after, 1.0, false);
    assert.equal(t3.action, 'sell'); near(t3.amountTWD, 100);   // 全賣掉 B 剛好 1x
    assert.equal(levSimToTarget(levSimulate(SIM_IN, {}).after, 0.9, false), null);
    assert.equal(levSimToTarget(levSimulate({ positions: SIM_IN.positions, debtTWD: 500 }, {}).after, 1.2, true), null);
    assert.equal(levSimToTarget(b, 0, false), null);
    assert.equal(levSimToTarget(b, 'abc', false), null);
    assert.equal(levSimToTarget(null, 1.2, false), null);
});

test('levSim*: bad input never throws', () => {
    const bads = [undefined, null, NaN, 'x', 5, [], {}, { positions: 'x' }, { positions: [null, undefined, { valueTWD: 'a' }, { valueTWD: -5 }, { valueTWD: 10, factor: -2 }], cashLikeTWD: 'z', debtTWD: -3 }];
    for (const i of bads) for (const p of bads.concat([{ movePct: 'abc', fxPct: NaN, buyTWD: -5, buyFactor: 'q', sellLevPct: 999, borrowTWD: Infinity, cashDeltaTWD: undefined, moveBySymbol: 'x', factorBySymbol: 5 }])) {
        const r = levSimulate(i, p);
        assert.ok(r && r.before && r.after && Array.isArray(r.positions));
        for (const k of ['stockTWD', 'cashLikeTWD', 'totalTWD', 'debtTWD', 'netTWD', 'exposureTWD']) assert.ok(Number.isFinite(r.after[k]) || k === 'x', k);
        levSimCurve(i, p, [-10, 0, 10]); levSimToTarget(r.after, 1.5, true);
    }
    const r = levSimulate({ positions: [{ symbol: 'A', valueTWD: 10, factor: -2 }], cashLikeTWD: 'z', debtTWD: -3 }, {});
    near(r.after.totalTWD, 10); near(r.after.ratio, 1); near(r.after.debtTWD, 0);
});
