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
vm.runInContext(html.slice(from, to) + '\nthis.levFactorOf = levFactorOf; this.levPortfolio = levPortfolio;', ctx);
const { levFactorOf, levPortfolio } = ctx;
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
