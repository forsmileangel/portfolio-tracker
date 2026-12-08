const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'portfolio-tracker-v15.html'), 'utf8');
const from = html.indexOf('// #region Futu Outage BEGIN (pure)');
const to = html.indexOf('// #endregion Futu Outage END');
assert.ok(from >= 0 && to > from, 'Futu Outage block found');
const ctx = vm.createContext({});
vm.runInContext(html.slice(from, to), ctx);

const MAX = 5 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 9, 15, 0, 0);
const kind = o => ctx._futuOutageKind(Object.assign({ hasToken: true, inAlertWindow: true, status: { generatedAt: NOW, applied: 3 }, nowMs: NOW, maxAgeMs: MAX }, o));

test('no token -> null', () => assert.equal(kind({ hasToken: false, status: { failed: true } }), null));
test('outside alert window -> null', () => assert.equal(kind({ inAlertWindow: false, status: { generatedAt: NOW - 10 * MAX } }), null));
test('idle / null status -> null', () => {
    assert.equal(kind({ status: { idle: true } }), null);
    assert.equal(kind({ status: null }), null);
});
test('fresh -> null', () => assert.equal(kind({ status: { generatedAt: NOW - 60000 } }), null));
test('exactly max age -> null, just over -> stale', () => {
    assert.equal(kind({ status: { generatedAt: NOW - MAX } }), null);
    assert.equal(kind({ status: { generatedAt: NOW - MAX - 1 } }), 'stale');
});
test('failed without generatedAt -> failed', () => {
    assert.equal(kind({ status: { failed: true } }), 'failed');
    assert.equal(kind({ status: { failed: true, generatedAt: null } }), 'failed');
});
test('unparsable generatedAt without failed -> stale', () => assert.equal(kind({ status: { generatedAt: null, applied: 0 } }), 'stale'));
test('failed but old generatedAt present -> stale', () => assert.equal(kind({ status: { failed: true, generatedAt: NOW - 2 * MAX } }), 'stale'));
