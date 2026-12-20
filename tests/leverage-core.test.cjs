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
vm.runInContext(html.slice(from, to) + '\nthis.levFactorOf = levFactorOf; this.levPortfolio = levPortfolio; this.levSimulate = levSimulate; this.levSimCurve = levSimCurve; this.levPathMultiplier = levPathMultiplier; this.levSimTargetPlan = levSimTargetPlan; this.levSimStress = levSimStress; this.levSimNormalizeParam = levSimNormalizeParam; this.levSimFmtDrop = levSimFmtDrop;', ctx);
const { levFactorOf, levPortfolio, levSimulate, levSimCurve, levPathMultiplier, levSimTargetPlan, levSimStress, levSimNormalizeParam, levSimFmtDrop } = ctx;
// 停損搜尋的跌幅 d：淨值 ≤ 0.5 元算歸零，交點會偏一點點（斜率 1e5 時約 5e-6），所以用較寬的容差
const nearD = (x, y) => assert.ok(Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) < 1e-4, `${x} ≈ ${y} (d)`);
const near = (a, b) => assert.ok(Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`);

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

// ── 修正目標建議 levSimTargetPlan：每個解都回代 levSimulate 驗證剛好等於目標 ──
const book = (pairs, cashLikeTWD = 0, debtTWD = 0) => ({
    positions: pairs.map(([factor, valueTWD], i) => ({ symbol: 'P' + i, factor, valueTWD })), cashLikeTWD, debtTWD
});
// 把模擬結果當成新的起點（目標建議就是「在這個結果之後再做一筆交易」）
const snapOf = res => ({
    positions: res.positions.map(p => ({ symbol: p.symbol, factor: p.factor, valueTWD: p.afterTWD })),
    cashLikeTWD: res.after.cashLikeTWD, debtTWD: res.after.debtTWD
});
// which：'plain'（只變現）／'repay'（賣出後還款）；買進建議不用 which
function replayRatio(res, plan, which) {
    let params;
    if (plan.status === 'buy') params = { buyTWD: plan.buyTWD, buyFactor: plan.factor };
    else { const x = plan[which]; params = { sellLevPct: 100 * x.q, borrowTWD: -(x.payTWD || 0) }; }
    const f = levSimulate(snapOf(res), params);
    assert.equal(f.cashShort, false);
    return plan.useNet ? f.after.ratioNet : f.after.ratio;
}
function planFor(inp, params, t, useNet, bf) {
    const res = levSimulate(inp, params || {});
    return { res, plan: levSimTargetPlan(res, t, useNet, bf == null ? 2 : bf) };
}

test('levSimTargetPlan: sell proportionally, replay hits the target (3x 100k)', () => {
    const inp = book([[3, 100000]]);
    let { res, plan } = planFor(inp, {}, 2.5, false);
    assert.equal(plan.status, 'sell'); assert.equal(plan.repay, null);
    near(plan.plain.q, 0.25); near(plan.plain.sellTWD, 25000);
    near(replayRatio(res, plan, 'plain'), 2.5);
    ({ res, plan } = planFor(inp, {}, 1.5, false));
    assert.equal(plan.status, 'sell'); near(plan.plain.q, 0.75); near(plan.plain.sellTWD, 75000);
    near(replayRatio(res, plan, 'plain'), 1.5);
    // 全賣掉剛好 1 倍；再低做不到，回報全賣能到的倍數
    ({ res, plan } = planFor(inp, {}, 1, false));
    assert.equal(plan.status, 'sell'); near(plan.plain.q, 1);
    ({ res, plan } = planFor(inp, {}, 0.5, false));
    assert.equal(plan.status, 'sellImpossible'); assert.equal(plan.noLev, false); near(plan.bestRatio, 1);
});

test('levSimTargetPlan: 2x + 3x + cash sells each position 50%', () => {
    const { res, plan } = planFor(book([[2, 100000], [3, 100000]], 100000), {}, 1.5, false);
    assert.equal(plan.status, 'sell');
    near(plan.plain.q, 0.5); near(plan.plain.sellTWD, 100000);
    assert.deepEqual(Array.from(plan.plain.perPosition, x => x.symbol), ['P0', 'P1']);
    near(plan.plain.perPosition[0].sellTWD, 50000); near(plan.plain.perPosition[1].sellTWD, 50000);
    near(replayRatio(res, plan, 'plain'), 1.5);
});

test('levSimTargetPlan: buy follows the buy-factor menu', () => {
    const inp = book([[1, 100000]], 50000);
    let { res, plan } = planFor(inp, {}, 1.2, false, 3);
    assert.equal(plan.status, 'buy'); near(plan.buyTWD, 15000); assert.equal(plan.factor, 3);
    near(replayRatio(res, plan), 1.2);
    ({ res, plan } = planFor(inp, {}, 1.6, false, 3));
    assert.equal(plan.status, 'buy'); near(plan.buyTWD, 45000);
    near(replayRatio(res, plan), 1.6);
    ({ res, plan } = planFor(inp, {}, 1.2, false, 1));
    assert.equal(plan.status, 'buyNoEffect');
    ({ res, plan } = planFor(inp, {}, 1.2, false, 2));
    assert.equal(plan.status, 'buy'); near(plan.buyTWD, 30000); near(replayRatio(res, plan), 1.2);
    // 現金不夠：回缺口
    ({ res, plan } = planFor(inp, {}, 1.9, false, 3));
    assert.equal(plan.status, 'buyCashShort'); near(plan.buyTWD, 67500); near(plan.cashLikeTWD, 50000); near(plan.shortfallTWD, 17500);
    // 已買進之後的起點：在模擬結果之後再交易
    ({ res, plan } = planFor(inp, { buyTWD: 30000, buyFactor: 3 }, 1.6, false, 3));   // 現在 1.4x、現金剩 2 萬
    assert.equal(plan.status, 'buy'); near(plan.buyTWD, 15000); near(replayRatio(res, plan), 1.6);
});

test('levSimTargetPlan: float noise does not turn "just enough cash" into a shortfall', () => {
    assert.ok(1.1 * 100000 - 100000 > 10000);   // 浮點誤差：10000.000000000015
    const { res, plan } = planFor(book([[1, 90000]], 10000), {}, 1.1, false, 2);
    assert.equal(plan.status, 'buy'); near(plan.buyTWD, 10000);
    near(replayRatio(res, plan), 1.1);
});

test('levSimTargetPlan: loan — repay option, only for net mode', () => {
    const inp = book([[2, 120000]], 0, 40000);
    // 含貸款 1.25x：只賣出變現做不到（全賣只到 1.5x），賣 q=5/6 並還款 4 萬可以
    let { res, plan } = planFor(inp, {}, 1.25, true);
    assert.equal(plan.status, 'sell'); assert.equal(plan.plain, null);
    near(plan.bestRatio, 1.5);
    near(plan.repay.q, 5 / 6); near(plan.repay.payTWD, 40000); near(plan.repay.sellTWD, 100000);
    near(replayRatio(res, plan, 'repay'), 1.25);
    // 含貸款 2.5x：變現賣 4 萬；還款版賣 2 萬、還 2 萬
    ({ res, plan } = planFor(inp, {}, 2.5, true));
    near(plan.plain.sellTWD, 40000); near(plan.plain.q, 1 / 3);
    near(plan.repay.sellTWD, 20000); near(plan.repay.payTWD, 20000); near(plan.repay.q, 1 / 6);
    near(replayRatio(res, plan, 'plain'), 2.5); near(replayRatio(res, plan, 'repay'), 2.5);
    // 不含貸款：不提供還款選項（還款會讓不含貸款的倍數上升）
    ({ res, plan } = planFor(inp, {}, 1.6, false));
    assert.equal(plan.status, 'sell'); assert.equal(plan.repay, null);
    near(replayRatio(res, plan, 'plain'), 1.6);
    ({ res, plan } = planFor(inp, {}, 1.0, false));
    near(plan.plain.q, 1);
    // 含貸款：連還款都做不到
    ({ res, plan } = planFor(inp, {}, 0.5, true));
    assert.equal(plan.status, 'sellImpossible'); near(plan.bestRatio, 1.5); near(plan.repayBestRatio, (240000 - 120000 - 40000) / 80000);
});

test('levSimTargetPlan: blocked states and regressions of the old 2x answers', () => {
    // 淨值 ≤ 0（含貸款）／總資產 ≤ 0
    assert.equal(planFor(book([[2, 100000]], 0, 100000), {}, 2, true).plan.status, 'noEquity');
    assert.equal(planFor(book([[2, 100000]], 0, 150000), {}, 2, true).plan.status, 'noEquity');
    assert.equal(planFor(book([]), {}, 2, false).plan.status, 'noEquity');
    // 目前設定現金已經不夠
    const short = levSimulate(book([], 50000), { buyTWD: 80000, buyFactor: 2 });
    assert.equal(short.cashShort, true);
    assert.equal(levSimTargetPlan(short, 2, false, 2).status, 'cashShort');
    // 目標無效
    for (const t of [0, -1, 'abc', null, undefined, NaN, '']) assert.equal(planFor(book([[2, 100]], 100), {}, t, false).plan.status, 'invalid');
    assert.equal(levSimTargetPlan(null, 1.5, false, 2).status, 'invalid');
    // 已在目標
    const r0 = levSimulate(book([[1, 100000]], 50000), {});
    assert.equal(levSimTargetPlan(r0, r0.after.ratio, false, 2).status, 'onTarget');
    // 沒有槓桿部位可賣
    const p1 = levSimTargetPlan(levSimulate(book([[1, 100000]], 0), {}), 0.8, false, 2);
    assert.equal(p1.status, 'sellImpossible'); assert.equal(p1.noLev, true);
    // 回歸：全部都是 2 倍部位時，金額與舊 levSimToTarget（E − t·D、t·D − E）相同
    const hi = { positions: [{ symbol: 'L', valueTWD: 300, factor: 2 }, { symbol: 'S', valueTWD: 100, factor: 1 }], cashLikeTWD: 100, debtTWD: 100 };
    const res = levSimulate(hi, { movePct: 10 }), a = res.after;
    for (const useNet of [false, true]) {
        const cur = useNet ? a.ratioNet : a.ratio, target = cur - 0.2;
        const plan = levSimTargetPlan(res, target, useNet, 2);
        near(plan.plain.sellTWD, a.exposureTWD - target * (useNet ? a.netTWD : a.totalTWD));
        near(replayRatio(res, plan, 'plain'), target);
    }
    const lo = { positions: [{ symbol: 'S', valueTWD: 100, factor: 1 }], cashLikeTWD: 200, debtTWD: 0 };
    const rl = levSimulate(lo, {});
    const pl = levSimTargetPlan(rl, 1.3, false, 2);
    assert.equal(pl.status, 'buy'); near(pl.buyTWD, 1.3 * rl.after.totalTWD - rl.after.exposureTWD);
    near(replayRatio(rl, pl), 1.3);
});

test('levSimTargetPlan: also sells the newly bought position (it is part of the post-simulation snapshot)', () => {
    const { res, plan } = planFor(book([], 100000), { buyTWD: 100000, buyFactor: 3 }, 2, false);
    assert.equal(plan.status, 'sell'); near(plan.plain.q, 0.5);
    assert.equal(plan.plain.perPosition[0].symbol, '(新買進)'); near(plan.plain.perPosition[0].sellTWD, 50000);
    near(replayRatio(res, plan, 'plain'), 2);
});

// ── 風險警戒 levSimStress ──
test('levSimStress: first crossing of warn ratio and net <= 0 (non-monotone path)', () => {
    const inp = { positions: [{ symbol: 'A', factor: 1, valueTWD: 100000 }, { symbol: 'B', factor: 2, valueTWD: 100000 }], cashLikeTWD: 20000, debtTWD: 100000 };
    let st = levSimStress(levSimulate(inp, {}), { warnRatio: 3 });
    nearD(st.warnAt, 0.1); nearD(st.zeroAt, 0.4);
    assert.equal(st.alreadyWarn, false); assert.equal(st.alreadyNeg, false); assert.equal(st.noLoan, false);
    near(st.perPosition[0].lossPer1Pct, 1000); near(st.perPosition[1].lossPer1Pct, 2000); near(st.totalLossPer1Pct, 3000);
    // 對照主引擎：跌 10% 時含貸款剛好 3 倍；跌 40% 淨值 0
    near(levSimulate(inp, { movePct: -10 }).after.ratioNet, 3);
    assert.equal(levSimulate(inp, { movePct: -40 }).after.ratioNet, null);
    st = levSimStress(levSimulate({ ...inp, debtTWD: 40000 }, {}), { warnRatio: 3 });
    nearD(st.warnAt, 0.6); nearD(st.zeroAt, 0.8);
    // 沒有貸款：兩者都沒有（淨值不會因下跌歸零）
    st = levSimStress(levSimulate({ ...inp, debtTWD: 0 }, {}), { warnRatio: 3 });
    assert.equal(st.warnAt, null); assert.equal(st.zeroAt, null); assert.equal(st.noLoan, true);
    // 警戒倍數很高
    nearD(levSimStress(levSimulate(inp, {}), { warnRatio: 10 }).warnAt, 880 / 2500);
    // 起點就已超過
    st = levSimStress(levSimulate(inp, {}), { warnRatio: 2 });
    assert.equal(st.alreadyWarn, true); assert.equal(st.warnAt, 0);
    st = levSimStress(levSimulate({ ...inp, debtTWD: 220000 }, {}), { warnRatio: 3 });
    assert.equal(st.alreadyNeg, true); assert.equal(st.zeroAt, 0); assert.equal(st.warnAt, 0);
    // 沒有警戒倍數：warnAt 只剩「淨值 ≤ 0」
    st = levSimStress(levSimulate(inp, {}), {});
    nearD(st.warnAt, st.zeroAt);
});

test('levSimStress: starts from the post-simulation positions; multi-day model is shared', () => {
    const inp = book([[2, 100000]], 0, 80000);
    // 模擬後：賣掉 2 倍的 50%（賣款 5 萬拿去還款，現金 0）→ 2 倍剩 5 萬、貸款 3 萬
    const res = levSimulate(inp, { sellLevPct: 50, borrowTWD: -50000 });
    near(res.after.debtTWD, 30000); near(res.after.cashLikeTWD, 0);
    const st = levSimStress(res, { warnRatio: 3 });
    // 淨值 = 5 萬×(1−2d) − 3 萬 = 0 → d = 0.2
    nearD(st.zeroAt, 0.2);
    // 1 倍標的不受多日波動影響：兩種模型結果一致
    const one = levSimulate(book([[1, 100000]], 0, 50000), {});
    const a = levSimStress(one, { warnRatio: 4 }), b = levSimStress(one, { warnRatio: 4, model: { multiDay: true, pathDays: 60, pathVolPct: 40 } });
    nearD(a.warnAt, 1 / 3); nearD(b.warnAt, a.warnAt); nearD(b.zeroAt, a.zeroAt); nearD(a.zeroAt, 0.5);
    // 2 倍標的：多日模式（年化波動 40%）與單日不同，但仍能算出
    const two = levSimulate(book([[2, 100000]], 0, 50000), {});
    const c = levSimStress(two, { warnRatio: 3, model: { multiDay: true, pathDays: 60, pathVolPct: 40 } });
    assert.ok(c.zeroAt > 0 && c.zeroAt < 1);
    // 損失 1% 與模型無關
    near(c.totalLossPer1Pct, 2000);
});

// ── 多日模式 levPathMultiplier ──
test('levPathMultiplier: single day equals the old formula; 1x is exact; edge cases', () => {
    for (const [R, f] of [[0.1, 2], [-0.3, 3], [-0.6, 2], [0.5, 1], [1.5, 3], [-1.2, 2]]) {
        near(levPathMultiplier(R, f, 1, 40), Math.max(0, 1 + f * R));
        near(levPathMultiplier(R, f, 0, 40), Math.max(0, 1 + f * R));
        near(levPathMultiplier(R, f, undefined, 40), Math.max(0, 1 + f * R));
    }
    for (const days of [2, 20, 60, 250, 251]) for (const vol of [0, 20, 40, 60]) {
        assert.equal(levPathMultiplier(0.1, 1, days, vol), 1.1);   // 1 倍標的不受波動影響（剛好 1+R）
        assert.equal(levPathMultiplier(-0.3, 1, days, vol), 0.7);
    }
    assert.equal(levPathMultiplier(-1, 2, 60, 40), 0);
    assert.equal(levPathMultiplier(-1.5, 3, 60, 40), 0);
    assert.equal(levPathMultiplier(-1, 1, 60, 40), 0);
    assert.equal(levPathMultiplier(0, 3, 2, 1000), 0);   // 某天跌破 1/f（3 倍跌超過 33.3%）就歸零
    assert.ok(Number.isFinite(levPathMultiplier(0.1, 2, 250, 'abc')));
});

test('levPathMultiplier: sigma 0 is the smooth path; matches an independent day-by-day replay', () => {
    const daily = (f, r) => Math.max(0, 1 + f * Math.expm1(r));
    for (const days of [2, 3, 20, 60, 250, 251]) for (const vol of [0, 20, 40, 60]) for (const f of [1, 2, 3]) for (const R of [0.1, 0, -0.3]) {
        const mu = Math.log1p(R) / days, m = days - days % 2, a = vol / 100 / Math.sqrt(252) * Math.sqrt(days / m);
        let nav = 1, underlying = 1, sumSq = 0;
        for (let i = 0; i < days; i++) {
            const r = i === m ? mu : mu + (i % 2 ? -a : a);
            nav *= daily(f, r); underlying *= Math.exp(r); sumSq += (r - mu) ** 2;
        }
        assert.ok(Math.abs(underlying - (1 + R)) < 1e-9);                       // 期末總報酬正確
        assert.ok(Math.abs(Math.sqrt(sumSq / days * 252) - vol / 100) < 1e-9);  // 年化波動正確
        assert.ok(Math.abs(nav - levPathMultiplier(R, f, days, vol)) < 1e-9, `${days}/${vol}/${f}/${R}`);
        if (vol === 0) near(levPathMultiplier(R, f, days, 0), Math.pow(daily(f, mu), days));
    }
});

test('levPathMultiplier: reference table from the review (underlying +10% / flat, 250 days)', () => {
    const pct = (R, f, d, v) => ((levPathMultiplier(R, f, d, v) - 1) * 100).toFixed(2);
    assert.equal(pct(0.1, 2, 250, 40), '3.24'); assert.equal(pct(0.1, 3, 250, 40), '-17.34');
    assert.equal(pct(0, 2, 250, 40), '-14.69'); assert.equal(pct(0, 3, 250, 40), '-37.94');
    assert.equal(pct(0.1, 2, 20, 0), '20.95'); assert.equal(pct(0.1, 3, 20, 0), '32.92');
    assert.equal(pct(0.1, 2, 60, 40), '16.48'); assert.equal(pct(0.1, 3, 60, 40), '18.75');
    assert.equal(pct(0.1, 2, 250, 60), '-15.35'); assert.equal(pct(0.1, 3, 250, 60), '-54.54');
    assert.ok(levPathMultiplier(0.1, 3, 250, 60) < levPathMultiplier(0.1, 2, 250, 60));
});

test('levSimulate / levSimCurve: multiDay switches the move model, off = old behavior', () => {
    const inp = { positions: [{ symbol: 'A', valueTWD: 100000, factor: 1 }, { symbol: 'B', valueTWD: 100000, factor: 2 }], cashLikeTWD: 0, debtTWD: 0 };
    const md = { movePct: 10, multiDay: true, pathDays: 250, pathVolPct: 40 };
    const r = levSimulate(inp, md);
    near(r.positions[0].afterTWD, 110000);                                   // 1 倍照 +10%
    near(r.positions[1].afterTWD, 100000 * levPathMultiplier(0.1, 2, 250, 40));
    // 關閉（或沒給）時和單日完全一樣，即使有給天數
    const off = levSimulate(inp, { movePct: 10, multiDay: false, pathDays: 250, pathVolPct: 40 });
    near(off.positions[1].afterTWD, 120000);
    near(levSimulate(inp, { movePct: 10 }).positions[1].afterTWD, 120000);
    // days = 1 的多日模式 = 單日
    near(levSimulate(inp, { movePct: 10, multiDay: true, pathDays: 1, pathVolPct: 40 }).positions[1].afterTWD, 120000);
    // 個別漲跌也走同一個模型
    near(levSimulate(inp, { ...md, movePct: 0, moveBySymbol: { B: 10 } }).positions[1].afterTWD, 100000 * levPathMultiplier(0.1, 2, 250, 40));
    // 曲線與快速表用同一個模型
    const c = levSimCurve(inp, md, [0, 10]);
    near(c[1].totalTWD, 110000 + 100000 * levPathMultiplier(0.1, 2, 250, 40));
});

test('FX: deposits in JPY/EUR/... use the in-memory extra rates (not exchangeRates), cache as fallback', () => {
    const a = html.indexOf('function _fxCleanExtra(extra)'), b = html.indexOf('function _depositsTWD()');
    assert.ok(a > 0 && b > a, 'fx helpers found');
    let store = {};
    const c2 = vm.createContext({
        localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } },
        PT_FX_CACHE_KEY: 'pt_fx_v1'
    });
    vm.runInContext('let exchangeRates = { USD_TWD: 30, HKD_TWD: 4 }; let deposits = [{ currency: "JPY", amount: 100000 }, { currency: "USD", amount: 10 }, { currency: "TWD", amount: 5 }]; let _fxExtraRates = null; let _fxExtraFallback = null; let _fxExtraTs = null; let _fxExtraView = null;\n'
        + html.slice(a, b) + '\nthis.dep = _depositToTWD; this.setExtra = _setFxExtraRates; this.getRates = () => exchangeRates; this.setDeposits = d => { deposits = d; };', c2);
    const jpy = { currency: 'JPY', amount: 100000 };
    assert.equal(c2.dep(jpy), 0);                                            // 沒有任何匯率才是 0
    assert.equal(c2.dep({ currency: 'USD', amount: 10 }), 300);
    // 沒有即時值時退回快取（忽略 1 小時 TTL）
    store = { pt_fx_v1: JSON.stringify({ ts: 1, USD_TWD: 30, HKD_TWD: 4, extra: { JPY: 0.2, EUR: 35, BAD: -1 } }) };
    vm.runInContext('_fxExtraFallback = null;', c2);
    near(c2.dep(jpy), 20000);
    store = {};   // 解析結果在記憶體快取一次：快取被清掉仍能用
    near(c2.dep(jpy), 20000);
    // 即時值覆蓋；有存款用到的幣別匯率變了才回 true
    assert.equal(c2.setExtra({ JPY: 0.2, EUR: 36 }), false);                 // JPY 沒變（EUR 沒有存款）
    assert.equal(c2.setExtra({ JPY: 0.25, EUR: 36 }), true);
    near(c2.dep(jpy), 25000);
    assert.equal(c2.setExtra(null), false); assert.equal(c2.setExtra({}), false); assert.equal(c2.setExtra({ JPY: 'x' }), false);
    near(c2.dep(jpy), 25000);
    assert.equal(Object.prototype.hasOwnProperty.call(c2.getRates(), 'extra'), false);   // 不進 exchangeRates（會進 Gist payload）
});

test('levSim*: bad input never throws', () => {
    const bads = [undefined, null, NaN, 'x', 5, [], {}, { positions: 'x' }, { positions: [null, undefined, { valueTWD: 'a' }, { valueTWD: -5 }, { valueTWD: 10, factor: -2 }], cashLikeTWD: 'z', debtTWD: -3 }];
    for (const i of bads) for (const p of bads.concat([{ movePct: 'abc', fxPct: NaN, buyTWD: -5, buyFactor: 'q', sellLevPct: 999, borrowTWD: Infinity, cashDeltaTWD: undefined, moveBySymbol: 'x', factorBySymbol: 5 }])) {
        const r = levSimulate(i, p);
        assert.ok(r && r.before && r.after && Array.isArray(r.positions));
        for (const k of ['stockTWD', 'cashLikeTWD', 'totalTWD', 'debtTWD', 'netTWD', 'exposureTWD']) assert.ok(Number.isFinite(r.after[k]) || k === 'x', k);
        levSimCurve(i, p, [-10, 0, 10]); levSimTargetPlan(r, 1.5, true, 2); levSimStress(r, { warnRatio: 3, model: p });
    }
    const r = levSimulate({ positions: [{ symbol: 'A', valueTWD: 10, factor: -2 }], cashLikeTWD: 'z', debtTWD: -3 }, {});
    near(r.after.totalTWD, 10); near(r.after.ratio, 1); near(r.after.debtTWD, 0);
});

// ── 第二輪審查修正 ──

test('levSimulate: single-day step keeps the exact old expression, net ~0 is non-positive', () => {
    const inp = book([[3, 100000]], 0, 13000);
    const oldV = 100000 * Math.max(0, 1 + 3 * -29 / 100);
    for (const p of [{ movePct: -29 }, { movePct: -29, multiDay: false, pathDays: 250 }, { movePct: -29, multiDay: true, pathDays: 1, pathVolPct: 40 }, { movePct: -29, multiDay: true, pathDays: 0 }]) {
        const r = levSimulate(inp, p);
        assert.equal(r.positions[0].afterTWD, oldV);
        assert.equal(r.after.netTWD, oldV - 13000);
        assert.equal(r.after.ratioNet, null);
    }
    const c = levSimCurve(inp, {}, [-29, -30])[0];
    assert.equal(c.ratioNet, null); assert.equal(c.netTWD, oldV - 13000);
    // 另一個整數邊界：2.5 倍、−28%、貸款 30,000
    const r2 = levSimulate(book([[2.5, 100000]], 0, 30000), { movePct: -28 });
    assert.equal(r2.after.ratioNet, null); assert.ok(Math.abs(r2.after.netTWD) < 0.5);
    assert.equal(levSimCurve(book([[2.5, 100000]], 0, 30000), {}, [-28])[0].ratioNet, null);
    // 真正有淨值的情況不受影響
    near(levSimulate(book([[2, 100000]], 0, 50000), { movePct: -10 }).after.ratioNet, 160000 / 30000);
});

test('levSimStress: multi-day model really changes the answer (2x 100,000, debt 50,000, 60 days, 40%)', () => {
    const res = levSimulate(book([[2, 100000]], 0, 50000), {});
    const model = { multiDay: true, pathDays: 60, pathVolPct: 40 };
    const st = levSimStress(res, { warnRatio: 3, model });
    nearD(st.zeroAt, 0.27841552);
    nearD(levSimStress(res, { warnRatio: 3 }).zeroAt, 0.25);
    const net = d => {
        const mu = Math.log1p(-d) / 60, a = 0.4 / Math.sqrt(252);
        let nav = 1;
        for (let i = 0; i < 60; i++) nav *= Math.max(0, 1 + 2 * Math.expm1(mu + (i % 2 ? -a : a)));
        return 100000 * nav - 50000;
    };
    assert.ok(net(st.zeroAt - 1e-3) > 0 && net(st.zeroAt + 1e-3) < 0);
    assert.ok(Math.abs(net(st.zeroAt)) < 2);
    assert.equal(st.zeroFlat, false); assert.equal(st.alreadyNeg, false);
});

test('levSimStress: "already" comes from the post-simulation state, "flat" from the multi-day path', () => {
    const md = { multiDay: true, pathDays: 250, pathVolPct: 40 };
    const buyRes = (cash, debt) => levSimulate(book([], cash, debt), { buyTWD: 100000, buyFactor: 3 });
    // 模擬後 3 倍 10 萬 + 現金 10 萬、貸款 1 萬：400,000 ÷ 190,000 = 2.105 倍，已超過 2 倍（不是「250 天後」）
    let st = levSimStress(buyRes(200000, 10000), { warnRatio: 2, model: md });
    assert.equal(st.alreadyWarn, true); assert.equal(st.warnAt, 0); assert.equal(st.warnFlat, false); assert.equal(st.alreadyNeg, false);
    // 模擬後淨值 2 萬、15 倍，現在還沒到 20 倍；但 250 天即使原型持平，3 倍部位剩約 0.62，淨值也會 < 0
    st = levSimStress(buyRes(100000, 80000), { warnRatio: 20, model: md });
    assert.equal(st.alreadyNeg, false); assert.equal(st.alreadyWarn, false);
    assert.equal(st.zeroFlat, true); assert.equal(st.warnFlat, true); assert.equal(st.zeroAt, 0); assert.equal(st.warnAt, 0);
    // 單日模型沒有 flat 這回事
    st = levSimStress(buyRes(100000, 80000), { warnRatio: 20 });
    assert.equal(st.zeroFlat, false); assert.equal(st.warnFlat, false); assert.ok(st.zeroAt > 0);
});

test('levSimStress: a hit that only happens at d = 100% is not reported', () => {
    const res = levSimulate(book([[1, 100000]], 20000, 20000), {});
    const st = levSimStress(res, { warnRatio: 3 });
    nearD(st.warnAt, 0.9); assert.equal(st.zeroAt, null);
    // 現金 0、沒貸款的 1 倍部位：淨值只有跌 100% 才歸零 → null
    assert.equal(levSimStress(levSimulate(book([[1, 100000]]), {}), { warnRatio: 3 }).zeroAt, null);
    // 淨值不到 0.5 元算歸零
    assert.equal(levSimStress(levSimulate(book([[1, 100000]], 0, 99999), {}), {}).alreadyNeg, false);
    assert.equal(levSimStress(levSimulate(book([[1, 100000]], 0, 100000), {}), {}).alreadyNeg, true);
});

test('sub-1x positions: the sell slider and levSimTargetPlan sell the same positions (factor > 1)', () => {
    const inp = book([[2, 100000], [1, 100000]]);
    const params = { factorBySymbol: { P1: 0.5 } };
    const res = levSimulate(inp, params);
    near(res.after.ratio, 1.25);
    const plan = levSimTargetPlan(res, 1.1, false, 2);
    assert.equal(plan.status, 'sell'); near(plan.plain.q, 0.3); near(plan.plain.sellTWD, 30000);
    assert.deepEqual(Array.from(plan.plain.perPosition, x => x.symbol), ['P0']);
    const slider = levSimulate(inp, { ...params, sellLevPct: 100 * plan.plain.q });
    near(slider.after.ratio, 1.1); near(slider.positions[1].afterTWD, 100000); near(slider.positions[0].afterTWD, 70000);
    // 低於 1 倍不算槓桿部位（占比與賣出都一樣）
    near(res.after.leveragedPct, 100000 / 200000 * 100); near(res.after.levValueTWD, 100000);
    near(levSimulate(book([[0.5, 100000]]), {}).after.leveragedPct, 0);
    // 首頁的 levPortfolio 不動：仍把 ≠ 1 的當成清單成員
    assert.equal(levPortfolio([{ symbol: 'A', valueTWD: 100, factor: 0.5 }], 0).members.length, 1);
});

test('levSimNormalizeParam: move clamp [-100, 1000], repay never above the loan', () => {
    assert.equal(levSimNormalizeParam('movePct', 1e8), 1000);
    assert.equal(levSimNormalizeParam('movePct', -150), -100);
    assert.equal(levSimNormalizeParam('movePct', 'abc'), 0);
    assert.equal(levSimNormalizeParam('movePct', 37.5), 37.5);
    // 曲線點數有上限：(1000 − (−100)) / 5 + 1 = 221
    assert.equal((levSimNormalizeParam('movePct', 1e8) - levSimNormalizeParam('movePct', -1e8)) / 5 + 1, 221);
    assert.equal(levSimNormalizeParam('borrowTWD', -99999, 40000), -40000);
    assert.equal(levSimNormalizeParam('borrowTWD', -30000, 40000), -30000);
    assert.equal(levSimNormalizeParam('borrowTWD', -5, 0) + 0, 0);
    assert.equal(levSimNormalizeParam('borrowTWD', 50000, 40000), 50000);
    assert.equal(levSimNormalizeParam('borrowTWD', -99999, null), -99999);   // 貸款讀不到：不限制
    assert.equal(levSimNormalizeParam('borrowTWD', -99999, undefined), -99999);
    assert.equal(levSimNormalizeParam('buyTWD', -1000), 0);
    assert.equal(levSimNormalizeParam('sellLevPct', 500), 100);
    assert.equal(levSimNormalizeParam('pathDays', 0), 1);
    assert.equal(levSimNormalizeParam('pathDays', 'x'), 60);
    assert.equal(levSimNormalizeParam('buyFactor', 5), 2);
    assert.equal(levSimNormalizeParam('buyFactor', '3'), 3);
});

test('levPathMultiplier: one zero day returns 0 even if the other day overflows', () => {
    assert.equal(levPathMultiplier(0, 3, 2, 2000000), 0);
    assert.equal(levPathMultiplier(0, 3, 3, 2000000), 0);
});

test('FX: per-currency merge, older data ignored, last valid rate kept in memory and cache', () => {
    const sa = html.indexOf('function _saveFxCache('), sb = html.indexOf('function _fxAgeStr(');
    const a = html.indexOf('function _fxCleanExtra(extra)'), b = html.indexOf('function _depositsTWD()');
    assert.ok(sa > 0 && sb > sa && a > 0 && b > a);
    let store = {};
    const c = vm.createContext({
        localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } },
        PT_FX_CACHE_KEY: 'pt_fx_v1'
    });
    vm.runInContext('let exchangeRates = { USD_TWD: 30, HKD_TWD: 4 }; let deposits = [{ currency: "JPY", amount: 100000 }, { currency: "EUR", amount: 10 }]; let _fxExtraRates = null; let _fxExtraFallback = null; let _fxExtraTs = null; let _fxExtraView = null;\n'
        + html.slice(sa, sb) + '\n' + html.slice(a, b) + '\nthis.save = _saveFxCache; this.dep = _depositToTWD; this.setExtra = _setFxExtraRates; this.ts = () => _fxExtraTs;', c);
    const jpy = { currency: 'JPY', amount: 100000 }, eur = { currency: 'EUR', amount: 10 };
    // 快取逐幣合併：第二次回應沒有 JPY，快取仍留著上次的 JPY
    c.save(30, 4, { JPY: 0.25, EUR: 35 });
    c.save(30, 4, { EUR: 36, SGD: 24 });
    const cached = JSON.parse(store.pt_fx_v1).extra;
    assert.deepEqual({ ...cached }, { JPY: 0.25, EUR: 36, SGD: 24 });
    // 記憶體合併
    assert.equal(c.setExtra({ JPY: 0.25, EUR: 35 }, 1000), true);
    near(c.dep(jpy), 25000);
    assert.equal(c.setExtra({ EUR: 36 }, 2000), true);   // 缺 JPY：保留 0.25；EUR 有存款且變了
    near(c.dep(jpy), 25000); near(c.dep(eur), 360);
    // 較舊的資料略過（例如晚回來的靜默更新套用舊快取）
    assert.equal(c.setExtra({ JPY: 0.2, EUR: 30 }, 500), false);
    near(c.dep(jpy), 25000); near(c.dep(eur), 360);
    // 沒有時間戳照常套用，但不把時間往回調
    assert.equal(c.setExtra({ JPY: 0.3 }), true); near(c.dep(jpy), 30000); assert.equal(c.ts(), 2000);
    assert.equal(c.setExtra({ JPY: 0.1 }, 1500), false);
    // 沒有存款的幣別變動不算 changed；壞值忽略
    assert.equal(c.setExtra({ SGD: 20 }, 3000), false);
    assert.equal(c.setExtra({ JPY: -1, EUR: 'x' }, 4000), false);
    near(c.dep(jpy), 30000);
});

// ── 第三輪審查修正 ──
test('levSimStress / levSimFmtDrop: no false precision near 100%', () => {
    // 1 倍 1,000 + 現金與貸款各 20,000：淨值 = 1000 × (1 − d)，≤ 0.5 元時 d = 99.95%
    const st = levSimStress(levSimulate(book([[1, 1000]], 20000, 20000), {}), { warnRatio: 3 });
    nearD(st.zeroAt, 0.9995);
    assert.equal(levSimFmtDrop(st.zeroAt), '超過 99.9%');
    // 100,000 的版本要到 99.9995% 才達門檻，超出掃描範圍（0.9999）→ null（畫面寫「跌幅未滿 99.99%」）
    assert.equal(levSimStress(levSimulate(book([[1, 100000]], 20000, 20000), {}), { warnRatio: 3 }).zeroAt, null);
    assert.equal(levSimFmtDrop(0.375), '37.5%'); assert.equal(levSimFmtDrop(0.9), '90.0%'); assert.equal(levSimFmtDrop(0), '0.0%');
    assert.equal(levSimFmtDrop(1), '超過 99.9%'); assert.equal(levSimFmtDrop(0.99995), '超過 99.9%');
    assert.equal(levSimFmtDrop(null), '—'); assert.equal(levSimFmtDrop(NaN), '—'); assert.equal(levSimFmtDrop(-0.1), '—');
});

test('levSimTargetPlan: net threshold equals _levSimStats (0.5 TWD)', () => {
    const res = levSimulate(book([[2, 100000]], 0, 99999.5), {});
    assert.equal(res.after.ratioNet, null);
    assert.equal(levSimTargetPlan(res, 2, true, 2).status, 'noEquity');
    assert.equal(levSimTargetPlan(res, 1.5, false, 2).status, 'sell');   // 不含貸款不受影響
    const res2 = levSimulate(book([[2, 100000]], 0, 99999), {});          // 淨值 1 元：還算得出
    assert.notEqual(levSimTargetPlan(res2, 2, true, 2).status, 'noEquity');
});

function fxCtx(store0, deposits) {
    const sa = html.indexOf('function _saveFxCache('), sb = html.indexOf('function _fxAgeStr(');
    const a = html.indexOf('function _fxCleanExtra(extra)'), b = html.indexOf('function _depositsTWD()');
    const state = { store: store0 };
    const c = vm.createContext({
        localStorage: { getItem: k => (k in state.store ? state.store[k] : null), setItem: (k, v) => { state.store[k] = v; } },
        PT_FX_CACHE_KEY: 'pt_fx_v1'
    });
    vm.runInContext(`let exchangeRates = { USD_TWD: 30, HKD_TWD: 4 }; let deposits = ${JSON.stringify(deposits)}; let _fxExtraRates = null; let _fxExtraFallback = null; let _fxExtraTs = null; let _fxExtraView = null;\n`
        + html.slice(sa, sb) + '\n' + html.slice(a, b) + '\nthis.dep = _depositToTWD; this.setExtra = _setFxExtraRates; this.ts = () => _fxExtraTs; this.loaded = () => _fxExtraFallback !== null;', c);
    return c;
}
const FX_DEP = [{ currency: 'JPY', amount: 100000 }, { currency: 'EUR', amount: 10 }];

test('FX: "changed" does not depend on whether the cache fallback was loaded; setter never reads the cache', () => {
    const cache = JSON.stringify({ ts: 100, USD_TWD: 30, HKD_TWD: 4, extra: { JPY: 0.2 } });
    const jpy = { currency: 'JPY', amount: 100000 };
    const A = fxCtx({ pt_fx_v1: cache }, FX_DEP);
    assert.equal(A.loaded(), false);
    assert.equal(A.setExtra({ JPY: 0.25 }, 500), true);
    assert.equal(A.loaded(), false);                       // setter 沒有讀快取
    const B = fxCtx({ pt_fx_v1: cache }, FX_DEP);
    near(B.dep(jpy), 20000); assert.equal(B.loaded(), true);
    assert.equal(B.setExtra({ JPY: 0.25 }, 500), true);
    near(A.dep(jpy), 25000); near(B.dep(jpy), 25000);      // 兩種情況結果一致
});

test('FX: fallback remembers the cache timestamp; older batch only fills missing currencies', () => {
    const jpy = { currency: 'JPY', amount: 100000 }, eur = { currency: 'EUR', amount: 10 };
    const C = fxCtx({ pt_fx_v1: JSON.stringify({ ts: 200, extra: { JPY: 0.25 } }) }, FX_DEP);
    near(C.dep(jpy), 25000); assert.equal(C.ts(), 200);
    assert.equal(C.setExtra({ JPY: 0.2 }, 100), false);    // 比快取舊：不倒退
    near(C.dep(jpy), 25000);
    const D = fxCtx({}, FX_DEP);
    assert.equal(D.setExtra({ EUR: 35 }, 200), true);
    assert.equal(D.setExtra({ JPY: 0.25, EUR: 30 }, 100), true);   // 舊批次補上缺的 JPY，不覆蓋已有的 EUR
    near(D.dep(jpy), 25000); near(D.dep(eur), 350); assert.equal(D.ts(), 200);
    assert.equal(D.setExtra({ JPY: 0.1, EUR: 20 }, 50), false);    // 兩個幣別都已有
    near(D.dep(jpy), 25000); near(D.dep(eur), 350);
});

test('FX: null / undefined / non-finite ts means "no timestamp" (applies, does not move the clock)', () => {
    const jpy = { currency: 'JPY', amount: 100000 };
    const E = fxCtx({}, FX_DEP);
    E.setExtra({ JPY: 0.2 }, 200);
    let rate = 0.2;
    for (const bad of [null, undefined, NaN, Infinity, 'x']) {
        rate += 0.01;
        assert.equal(E.setExtra({ JPY: rate }, bad), true);
        near(E.dep(jpy), 100000 * rate); assert.equal(E.ts(), 200);
    }
    assert.equal(E.setExtra({ JPY: 0.9 }, 199), false);   // 明確的舊數字才算舊
});
