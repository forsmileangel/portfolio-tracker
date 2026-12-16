const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
// vm 內建立的物件原型屬於另一個 realm，strict deepEqual 會判定不同 → 先轉成本 realm 的純資料再比
const eq = (a, b, m) => assert.deepStrictEqual(a == null ? a : JSON.parse(JSON.stringify(a)), b, m);
const { test } = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'portfolio-tracker-v15.html'), 'utf8');
const from = html.indexOf('// #region US Ext Core BEGIN (pure)');
const to = html.indexOf('// #endregion US Ext Core END');
assert.ok(from >= 0 && to > from, 'US Ext Core block found');
const ctx = vm.createContext({});
vm.runInContext(
    html.slice(from, to)
    + '\nthis.usExtShiftDate = usExtShiftDate;'
    + '\nthis.usExtSessionAt = usExtSessionAt;'
    + '\nthis.usExtEntryHoldsPrice = usExtEntryHoldsPrice;'
    + '\nthis.usExtEntryInSession = usExtEntryInSession;'
    + '\nthis.usExtPnlAllowed = usExtPnlAllowed;'
    + '\nthis.usExtRowQuote = usExtRowQuote;',
    ctx
);
const {
    usExtShiftDate,
    usExtSessionAt,
    usExtEntryHoldsPrice,
    usExtEntryInSession,
    usExtPnlAllowed,
    usExtRowQuote
} = ctx;

const utc = (iso) => Date.parse(iso);
const allTrading = () => true;
const normalClose = () => 960;

test('usExtShiftDate: month, year, leap year', () => {
    assert.equal(usExtShiftDate('2026-12-14', 1), '2026-12-15');
    assert.equal(usExtShiftDate('2026-12-31', 1), '2027-01-01');
    assert.equal(usExtShiftDate('2026-01-01', -1), '2025-12-31');
    assert.equal(usExtShiftDate('2028-02-28', 1), '2028-02-29');
    assert.equal(usExtShiftDate('bad', 1), null);
});

test('usExtSessionAt: winter EST full week boundaries (2026-12-13 Sun .. 2026-12-20 Sun)', () => {
    // Sun 2026-12-13 20:59 EST -> weekend null; 21:00 EST -> Mon overnight
    assert.equal(usExtSessionAt(utc('2026-12-14T01:59:00Z'), allTrading, normalClose), null);
    eq(
        usExtSessionAt(utc('2026-12-14T02:00:00Z'), allTrading, normalClose),
        { session: 'overnight', tradeDate: '2026-12-14' }
    );
    // Sun 23:59 EST and Mon 00:00 EST -> Mon overnight
    eq(
        usExtSessionAt(utc('2026-12-14T04:59:00Z'), allTrading, normalClose),
        { session: 'overnight', tradeDate: '2026-12-14' }
    );
    eq(
        usExtSessionAt(utc('2026-12-14T05:00:00Z'), allTrading, normalClose),
        { session: 'overnight', tradeDate: '2026-12-14' }
    );
    // Mon 03:59 EST -> overnight; 04:00 EST -> pre
    eq(
        usExtSessionAt(utc('2026-12-14T08:59:00Z'), allTrading, normalClose),
        { session: 'overnight', tradeDate: '2026-12-14' }
    );
    eq(
        usExtSessionAt(utc('2026-12-14T09:00:00Z'), allTrading, normalClose),
        { session: 'pre', tradeDate: '2026-12-14' }
    );
    // Mon 09:29 EST -> pre; 09:30 EST -> regular (null)
    eq(
        usExtSessionAt(utc('2026-12-14T14:29:00Z'), allTrading, normalClose),
        { session: 'pre', tradeDate: '2026-12-14' }
    );
    assert.equal(usExtSessionAt(utc('2026-12-14T14:30:00Z'), allTrading, normalClose), null);
    // Mon 15:59 EST -> regular (null); 16:00 EST -> after
    assert.equal(usExtSessionAt(utc('2026-12-14T20:59:00Z'), allTrading, normalClose), null);
    eq(
        usExtSessionAt(utc('2026-12-14T21:00:00Z'), allTrading, normalClose),
        { session: 'after', tradeDate: '2026-12-14' }
    );
    // Mon 19:59 EST -> after; 20:00..20:59 EST -> pause (null); 21:00 EST -> Tue overnight
    eq(
        usExtSessionAt(utc('2026-12-15T00:59:00Z'), allTrading, normalClose),
        { session: 'after', tradeDate: '2026-12-14' }
    );
    assert.equal(usExtSessionAt(utc('2026-12-15T01:00:00Z'), allTrading, normalClose), null);
    assert.equal(usExtSessionAt(utc('2026-12-15T01:59:00Z'), allTrading, normalClose), null);
    eq(
        usExtSessionAt(utc('2026-12-15T02:00:00Z'), allTrading, normalClose),
        { session: 'overnight', tradeDate: '2026-12-15' }
    );
    // Fri 2026-12-18 19:59 EST -> after; Fri 20:00 & 21:00 EST -> weekend null
    eq(
        usExtSessionAt(utc('2026-12-19T00:59:00Z'), allTrading, normalClose),
        { session: 'after', tradeDate: '2026-12-18' }
    );
    assert.equal(usExtSessionAt(utc('2026-12-19T01:00:00Z'), allTrading, normalClose), null);
    assert.equal(usExtSessionAt(utc('2026-12-19T02:00:00Z'), allTrading, normalClose), null);
    // Sat 2026-12-19 all day -> null
    assert.equal(usExtSessionAt(utc('2026-12-19T07:00:00Z'), allTrading, normalClose), null);
    assert.equal(usExtSessionAt(utc('2026-12-19T22:00:00Z'), allTrading, normalClose), null);
    assert.equal(usExtSessionAt(utc('2026-12-20T03:00:00Z'), allTrading, normalClose), null);
    // Sun 2026-12-20 12:00 & 20:59 EST -> null; Sun 21:00 EST -> Mon 2026-12-21 overnight
    assert.equal(usExtSessionAt(utc('2026-12-20T17:00:00Z'), allTrading, normalClose), null);
    assert.equal(usExtSessionAt(utc('2026-12-21T01:59:00Z'), allTrading, normalClose), null);
    eq(
        usExtSessionAt(utc('2026-12-21T02:00:00Z'), allTrading, normalClose),
        { session: 'overnight', tradeDate: '2026-12-21' }
    );
});

test('usExtSessionAt: summer EDT date (2026-07-14 Tue)', () => {
    // Mon 2026-07-13 20:59 EDT (UTC-4) -> pause; 21:00 EDT -> Tue overnight
    assert.equal(usExtSessionAt(utc('2026-07-14T00:59:00Z'), allTrading, normalClose), null);
    eq(
        usExtSessionAt(utc('2026-07-14T01:00:00Z'), allTrading, normalClose),
        { session: 'overnight', tradeDate: '2026-07-14' }
    );
    // Tue 03:59 EDT -> overnight; 04:00 EDT -> pre
    eq(
        usExtSessionAt(utc('2026-07-14T07:59:00Z'), allTrading, normalClose),
        { session: 'overnight', tradeDate: '2026-07-14' }
    );
    eq(
        usExtSessionAt(utc('2026-07-14T08:00:00Z'), allTrading, normalClose),
        { session: 'pre', tradeDate: '2026-07-14' }
    );
    // Tue 09:29 EDT -> pre; 09:30..15:59 EDT -> regular (null)
    eq(
        usExtSessionAt(utc('2026-07-14T13:29:00Z'), allTrading, normalClose),
        { session: 'pre', tradeDate: '2026-07-14' }
    );
    assert.equal(usExtSessionAt(utc('2026-07-14T13:30:00Z'), allTrading, normalClose), null);
    assert.equal(usExtSessionAt(utc('2026-07-14T19:59:00Z'), allTrading, normalClose), null);
    // Tue 16:00..19:59 EDT -> after; 20:00 EDT -> pause; 21:00 EDT -> Wed overnight
    eq(
        usExtSessionAt(utc('2026-07-14T20:00:00Z'), allTrading, normalClose),
        { session: 'after', tradeDate: '2026-07-14' }
    );
    eq(
        usExtSessionAt(utc('2026-07-14T23:59:00Z'), allTrading, normalClose),
        { session: 'after', tradeDate: '2026-07-14' }
    );
    assert.equal(usExtSessionAt(utc('2026-07-15T00:00:00Z'), allTrading, normalClose), null);
    eq(
        usExtSessionAt(utc('2026-07-15T01:00:00Z'), allTrading, normalClose),
        { session: 'overnight', tradeDate: '2026-07-15' }
    );
});

test('usExtSessionAt: holiday tradeDate -> null, unknown calendar -> trading day except weekend', () => {
    const isTrading = (d) => d !== '2026-12-15';
    // Mon 21:00 EST belongs to holiday Tue 2026-12-15 -> null
    assert.equal(usExtSessionAt(utc('2026-12-15T02:00:00Z'), isTrading, normalClose), null);
    // Holiday Tue pre & after -> null
    assert.equal(usExtSessionAt(utc('2026-12-15T10:00:00Z'), isTrading, normalClose), null);
    assert.equal(usExtSessionAt(utc('2026-12-15T22:00:00Z'), isTrading, normalClose), null);
    // Holiday Tue 21:00 EST belongs to trading Wed 2026-12-16 -> overnight
    eq(
        usExtSessionAt(utc('2026-12-16T02:00:00Z'), isTrading, normalClose),
        { session: 'overnight', tradeDate: '2026-12-16' }
    );
    // Calendar unknown (null) treated as trading day, but weekend still blocked
    const unknownCal = () => null;
    eq(
        usExtSessionAt(utc('2026-12-14T10:00:00Z'), unknownCal, null),
        { session: 'pre', tradeDate: '2026-12-14' }
    );
    assert.equal(usExtSessionAt(utc('2026-12-19T02:00:00Z'), unknownCal, null), null);
    assert.equal(usExtSessionAt(utc('2026-12-19T15:00:00Z'), unknownCal, null), null);
    assert.equal(usExtSessionAt(utc('2026-12-21T01:59:00Z'), unknownCal, null), null);
});

test('usExtSessionAt: early close 13:00 via closeMinFor', () => {
    // 2026-12-24 Thu early close 13:00 EST (780 min)
    const earlyClose = (d) => (d === '2026-12-24' ? 13 * 60 : 16 * 60);
    assert.equal(usExtSessionAt(utc('2026-12-24T17:59:00Z'), allTrading, earlyClose), null); // 12:59 EST
    eq(
        usExtSessionAt(utc('2026-12-24T18:00:00Z'), allTrading, earlyClose),
        { session: 'after', tradeDate: '2026-12-24' }
    ); // 13:00 EST
    eq(
        usExtSessionAt(utc('2026-12-25T00:59:00Z'), allTrading, earlyClose),
        { session: 'after', tradeDate: '2026-12-24' }
    ); // 19:59 EST
    assert.equal(usExtSessionAt(utc('2026-12-25T01:00:00Z'), allTrading, earlyClose), null); // 20:00 EST pause
    // Default closeMin = 960 when closeMinFor omitted
    assert.equal(usExtSessionAt(utc('2026-12-24T18:00:00Z'), allTrading), null);
});

test('usExtEntryHoldsPrice: after over weekend, overnight/pre stops at open and after close', () => {
    const friAfter = { price: 205.5, session: 'after', tradeDate: '2026-12-18', at: utc('2026-12-18T22:00:00Z') };
    assert.equal(usExtEntryHoldsPrice(friAfter, { status: 'closed', lastCompletedTradingDate: '2026-12-18' }), true);
    assert.equal(usExtEntryHoldsPrice(friAfter, { status: 'closed_or_holiday', lastCompletedTradingDate: '2026-12-18' }), true);
    assert.equal(usExtEntryHoldsPrice(friAfter, { status: 'not_open', lastCompletedTradingDate: '2026-12-18' }), true);
    assert.equal(usExtEntryHoldsPrice(friAfter, { status: 'open', lastCompletedTradingDate: '2026-12-18' }), false);
    assert.equal(usExtEntryHoldsPrice(friAfter, { status: 'closed', lastCompletedTradingDate: '2026-12-21' }), false);

    const tueOvernight = { price: 210, session: 'overnight', tradeDate: '2026-12-15', at: utc('2026-12-15T02:30:00Z') };
    assert.equal(usExtEntryHoldsPrice(tueOvernight, { status: 'closed', lastCompletedTradingDate: '2026-12-14' }), true);
    assert.equal(usExtEntryHoldsPrice(tueOvernight, { status: 'not_open', lastCompletedTradingDate: '2026-12-14' }), true);
    assert.equal(usExtEntryHoldsPrice(tueOvernight, { status: 'open', lastCompletedTradingDate: '2026-12-14' }), false);
    assert.equal(usExtEntryHoldsPrice(tueOvernight, { status: 'closed', lastCompletedTradingDate: '2026-12-15' }), false);

    const tuePre = { price: 212, session: 'pre', tradeDate: '2026-12-15', at: utc('2026-12-15T10:00:00Z') };
    assert.equal(usExtEntryHoldsPrice(tuePre, { status: 'not_open', lastCompletedTradingDate: '2026-12-14' }), true);
    assert.equal(usExtEntryHoldsPrice(tuePre, { status: 'open', lastCompletedTradingDate: '2026-12-14' }), false);
    assert.equal(usExtEntryHoldsPrice(tuePre, { status: 'closed', lastCompletedTradingDate: '2026-12-15' }), false);

    // Invalid inputs
    assert.equal(usExtEntryHoldsPrice(null, { status: 'closed', lastCompletedTradingDate: '2026-12-18' }), false);
    assert.equal(usExtEntryHoldsPrice({ price: 0, session: 'after', tradeDate: '2026-12-18', at: 1 }, { status: 'closed', lastCompletedTradingDate: '2026-12-18' }), false);
    assert.equal(usExtEntryHoldsPrice({ price: 100, session: 'regular', tradeDate: '2026-12-18', at: 1 }, { status: 'closed', lastCompletedTradingDate: '2026-12-18' }), false);
    assert.equal(usExtEntryHoldsPrice(friAfter, null), false);
});

test('usExtEntryInSession: overnight->pre allowed, pre->after rejected', () => {
    const overnight = { price: 100, session: 'overnight', tradeDate: '2026-12-15', at: utc('2026-12-15T03:00:00Z') };
    const pre = { price: 101, session: 'pre', tradeDate: '2026-12-15', at: utc('2026-12-15T10:00:00Z') };
    const after = { price: 102, session: 'after', tradeDate: '2026-12-15', at: utc('2026-12-15T22:00:00Z') };

    assert.equal(usExtEntryInSession(overnight, { session: 'overnight', tradeDate: '2026-12-15' }), true);
    assert.equal(usExtEntryInSession(overnight, { session: 'pre', tradeDate: '2026-12-15' }), true);
    assert.equal(usExtEntryInSession(pre, { session: 'pre', tradeDate: '2026-12-15' }), true);
    assert.equal(usExtEntryInSession(pre, { session: 'after', tradeDate: '2026-12-15' }), false);
    assert.equal(usExtEntryInSession(overnight, { session: 'after', tradeDate: '2026-12-15' }), false);
    assert.equal(usExtEntryInSession(after, { session: 'after', tradeDate: '2026-12-15' }), true);
    assert.equal(usExtEntryInSession(after, { session: 'after', tradeDate: '2026-12-16' }), false);
    assert.equal(usExtEntryInSession(after, { session: 'overnight', tradeDate: '2026-12-16' }), false);
    assert.equal(usExtEntryInSession(after, null), false);
    assert.equal(usExtEntryInSession(null, { session: 'after', tradeDate: '2026-12-15' }), false);
});

test('usExtPnlAllowed: Taipei 08:00 roll and Saturday targetDate null', () => {
    // Tue 10:00 Taipei (Mon 21:00 EST) overnight for Tue -> allowed
    assert.equal(
        usExtPnlAllowed({ session: 'overnight', tradeDate: '2026-12-15' }, '2026-12-15', '2026-12-14', '2026-12-15'),
        true
    );
    // Wed 06:00 Taipei (Tue 17:00 EST, before 08:00 roll) after-hours for Tue -> allowed
    assert.equal(
        usExtPnlAllowed({ session: 'after', tradeDate: '2026-12-15' }, '2026-12-15', '2026-12-14', '2026-12-15'),
        true
    );
    // Wed 08:30 Taipei (Tue 19:30 EST, after 08:00 roll) after-hours for Tue (previousTradingDate) -> allowed
    assert.equal(
        usExtPnlAllowed({ session: 'after', tradeDate: '2026-12-15' }, '2026-12-16', '2026-12-15', '2026-12-16'),
        true
    );
    // Sat 08:30 Taipei (Fri 19:30 EST) Saturday targetDate is null -> false
    assert.equal(
        usExtPnlAllowed({ session: 'after', tradeDate: '2026-12-18' }, '2026-12-19', '2026-12-18', null),
        false
    );
    // Overnight/pre cannot match previousTradingDate
    assert.equal(
        usExtPnlAllowed({ session: 'pre', tradeDate: '2026-12-15' }, '2026-12-16', '2026-12-15', '2026-12-16'),
        false
    );
    // Null ext -> false
    assert.equal(usExtPnlAllowed(null, '2026-12-15', '2026-12-14', '2026-12-15'), false);
});

test('usExtRowQuote: validation, illiquid tick age allowed, +5m future cap', () => {
    const ext = { session: 'overnight', tradeDate: '2026-12-15' };
    const nowMs = utc('2026-12-15T04:00:00Z');
    const maxAgeMs = 5 * 60 * 1000;
    const baseRow = {
        market: 'US',
        extPrice: 250.25,
        extSession: 'overnight',
        extTradeDate: '2026-12-15',
        extUpdatedAt: '2026-12-15T03:58:00Z'
    };

    eq(usExtRowQuote(baseRow, ext, nowMs, maxAgeMs), {
        price: 250.25,
        session: 'overnight',
        tradeDate: '2026-12-15',
        at: utc('2026-12-15T03:58:00Z')
    });

    // Illiquid stock: 2 hours old is still accepted despite maxAgeMs = 5 min
    eq(
        usExtRowQuote({ ...baseRow, extUpdatedAt: '2026-12-15T02:00:00Z' }, ext, nowMs, maxAgeMs),
        { price: 250.25, session: 'overnight', tradeDate: '2026-12-15', at: utc('2026-12-15T02:00:00Z') }
    );

    // Future tolerance: exact +5m ok, +5m+1ms rejected
    assert.ok(usExtRowQuote({ ...baseRow, extUpdatedAt: '2026-12-15T04:05:00.000Z' }, ext, nowMs, maxAgeMs));
    assert.equal(usExtRowQuote({ ...baseRow, extUpdatedAt: '2026-12-15T04:05:00.001Z' }, ext, nowMs, maxAgeMs), null);

    // Rejections
    assert.equal(usExtRowQuote(null, ext, nowMs, maxAgeMs), null);
    assert.equal(usExtRowQuote(baseRow, null, nowMs, maxAgeMs), null);
    assert.equal(usExtRowQuote({ ...baseRow, market: 'HK' }, ext, nowMs, maxAgeMs), null);
    assert.equal(usExtRowQuote({ ...baseRow, extSession: 'pre' }, ext, nowMs, maxAgeMs), null);
    assert.equal(usExtRowQuote({ ...baseRow, extSession: null }, ext, nowMs, maxAgeMs), null);
    assert.equal(usExtRowQuote({ ...baseRow, extTradeDate: '2026-12-14' }, ext, nowMs, maxAgeMs), null);
    assert.equal(usExtRowQuote({ ...baseRow, extPrice: null }, ext, nowMs, maxAgeMs), null);
    assert.equal(usExtRowQuote({ ...baseRow, extPrice: 0 }, ext, nowMs, maxAgeMs), null);
    assert.equal(usExtRowQuote({ ...baseRow, extPrice: -5 }, ext, nowMs, maxAgeMs), null);
    assert.equal(usExtRowQuote({ ...baseRow, extPrice: NaN }, ext, nowMs, maxAgeMs), null);
    assert.equal(usExtRowQuote({ ...baseRow, extPrice: true }, ext, nowMs, maxAgeMs), null);
    assert.equal(usExtRowQuote({ ...baseRow, extUpdatedAt: null }, ext, nowMs, maxAgeMs), null);
    assert.equal(usExtRowQuote({ ...baseRow, extUpdatedAt: 'not-a-date' }, ext, nowMs, maxAgeMs), null);
});
