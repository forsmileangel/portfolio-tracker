const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'portfolio-tracker-v15.html'), 'utf8');
const from = html.indexOf('// #region XTab Core BEGIN (pure)');
const to = html.indexOf('// #endregion XTab Core END');
assert.ok(from >= 0 && to > from, 'XTab Core block found');
const ctx = vm.createContext({});
vm.runInContext(html.slice(from, to), ctx);
const { xtabStateFp, xtabSaveDecision, xtabIncomingDecision, xtabReloadPlan } = ctx;

const plain = x => JSON.parse(JSON.stringify(x));
// 測試用 normalizer：只留結構欄位（同 _normalizeHoldingForHash 的精神，丟掉報價）
const norm = h => ({ id: h.id, symbol: h.symbol, quantity: h.quantity, costPrice: h.costPrice });
const H = (over) => Object.assign({ id: 1, symbol: 'AAPL', quantity: 10, costPrice: 100, currentPrice: 200, prevClose: 199 }, over);

test('xtabStateFp: empty / null', () => {
    for (const s of [null, undefined, {}, { holdings: [] }, { holdings: 'x' }, { holdings: {} }]) {
        assert.equal(xtabStateFp(s, norm), 'empty');
    }
    // normalizer 出錯 → null
    assert.equal(xtabStateFp({ holdings: [H()] }, () => { throw new Error('x'); }), null);
    assert.equal(xtabStateFp({ holdings: [H()] }, 'not a function'), null);
});

test('xtabStateFp: ignores quotes, rates, sheetUrl, savedAt', () => {
    const a = xtabStateFp({ holdings: [H()], currency: 'TWD', exchangeRates: { USD_TWD: 31 }, sheetUrl: 'a', savedAt: '1' }, norm);
    const b = xtabStateFp({ holdings: [H({ currentPrice: 999, prevClose: 1 })], currency: 'TWD', exchangeRates: { USD_TWD: 32 }, sheetUrl: 'b', savedAt: '2' }, norm);
    assert.equal(typeof a, 'string');
    assert.notEqual(a, 'empty');
    assert.equal(a, b);
});

test('xtabStateFp: differs when cost or currency differs', () => {
    const base = xtabStateFp({ holdings: [H()], currency: 'TWD' }, norm);
    assert.notEqual(xtabStateFp({ holdings: [H({ costPrice: 98 })], currency: 'TWD' }, norm), base);
    assert.notEqual(xtabStateFp({ holdings: [H()], currency: 'USD' }, norm), base);
    // currency 缺 → 視為 ''
    assert.equal(xtabStateFp({ holdings: [H()] }, norm), xtabStateFp({ holdings: [H()], currency: '' }, norm));
});

test('xtabSaveDecision', () => {
    // 不知道 → write
    assert.equal(xtabSaveDecision(null, 'L', 'M'), 'write');
    assert.equal(xtabSaveDecision(undefined, 'L', 'M'), 'write');
    assert.equal(xtabSaveDecision('S', null, 'M'), 'write');
    // 上次讀寫後沒人改過
    assert.equal(xtabSaveDecision('L', 'L', 'M'), 'write');
    // 別人寫的內容和本分頁記憶體相同
    assert.equal(xtabSaveDecision('M', 'L', 'M'), 'write');
    // 本分頁自己也改了 → 後寫的為準
    assert.equal(xtabSaveDecision('S', 'L', 'M'), 'write');
    // 別人改了、本分頁沒改 → stale
    assert.equal(xtabSaveDecision('S', 'L', 'L'), 'stale');
    // 別人清空持倉、本分頁沒改 → stale
    assert.equal(xtabSaveDecision('empty', 'L', 'L'), 'stale');
    // 記憶體指紋算不出來（null）→ 視為本分頁有變化 → write（同舊行為）
    assert.equal(xtabSaveDecision('S', 'L', null), 'write');
});

test('xtabIncomingDecision', () => {
    assert.equal(xtabIncomingDecision(null, 'L', 'M'), 'ignore');
    assert.equal(xtabIncomingDecision(undefined, 'L', 'M'), 'ignore');
    // 只有報價變了
    assert.equal(xtabIncomingDecision('L', 'L', 'M'), 'ignore');
    // 內容和本分頁相同
    assert.equal(xtabIncomingDecision('M', 'L', 'M'), 'ignore');
    assert.equal(xtabIncomingDecision('M', null, 'M'), 'ignore');
    // 其他 → stale
    assert.equal(xtabIncomingDecision('S', 'L', 'M'), 'stale');
    assert.equal(xtabIncomingDecision('S', 'L', 'L'), 'stale');
    assert.equal(xtabIncomingDecision('S', null, 'M'), 'stale');
    assert.equal(xtabIncomingDecision('empty', 'L', 'L'), 'stale');
});

test('xtabReloadPlan: reload', () => {
    const now = 1_000_000_000;
    assert.deepEqual(plain(xtabReloadPlan([], now)), { action: 'reload', waitMs: 0 });
    assert.deepEqual(plain(xtabReloadPlan([now - 10_000, now - 20_000], now)), { action: 'reload', waitMs: 0 });
    // 舊於 60 秒的不算進 1 分鐘內
    assert.deepEqual(plain(xtabReloadPlan([now - 61_000, now - 70_000, now - 80_000], now)), { action: 'reload', waitMs: 0 });
    // 舊於 10 分鐘的不算
    const old = Array.from({ length: 20 }, (_, i) => now - 11 * 60_000 - i);
    assert.deepEqual(plain(xtabReloadPlan(old, now)), { action: 'reload', waitMs: 0 });
});

test('xtabReloadPlan: wait with correct waitMs', () => {
    const now = 1_000_000_000;
    const p = xtabReloadPlan([now - 5_000, now - 40_000, now - 20_000], now);
    assert.equal(p.action, 'wait');
    assert.equal(p.waitMs, 20_000);   // 最舊 now-40000 + 60000 - now
    // 至少 1ms
    const q = xtabReloadPlan([now - 59_999.5, now - 1, now - 2], now);
    assert.equal(q.action, 'wait');
    assert.ok(q.waitMs >= 1);
});

test('xtabReloadPlan: stop', () => {
    const now = 1_000_000_000;
    const eight = Array.from({ length: 8 }, (_, i) => now - (i + 1) * 70_000);   // 8 次都在 10 分鐘內、1 分鐘內只有 0 次
    assert.deepEqual(plain(xtabReloadPlan(eight, now)), { action: 'stop', waitMs: 0 });
    // stop 優先於 wait
    const busy = Array.from({ length: 8 }, (_, i) => now - (i + 1) * 1_000);
    assert.equal(xtabReloadPlan(busy, now).action, 'stop');
    // 7 次 → 不 stop
    assert.equal(xtabReloadPlan(eight.slice(1), now).action, 'reload');
});

test('xtabReloadPlan: junk stamps', () => {
    const now = 1_000_000_000;
    for (const s of [null, undefined, 'x', 5, {}, [null, 'abc', NaN, Infinity, {}, undefined]]) {
        assert.deepEqual(plain(xtabReloadPlan(s, now)), { action: 'reload', waitMs: 0 });
    }
    // 壞值混合有效值：只算有效的
    const p = xtabReloadPlan(['abc', now - 1_000, null, now - 2_000, NaN, now - 3_000], now);
    assert.equal(p.action, 'wait');
    assert.equal(p.waitMs, 57_000);
});
