// 把你的輸出和標準答案逐格比對。
// 用法：node tools/compare.js <golden 資料夾> <你的輸出資料夾>
//   你的資料夾裡有哪些檔名和 golden 相同（*.csv、*.model.json），就比哪些；缺的檔案會列出來。
//   CSV：以 time 對齊每一列，只比兩邊都有的欄位。文字（time、color、lastTime）必須完全相同；
//        數字容許誤差 1e-9 × max(1, |答案|, |你的|)（不同語言的數字轉文字會有極小差異）；空格代表「沒有值」，兩邊都要是空的。
//   model.json：逐一比對 golden 裡的每個欄位（數字同樣容許 1e-9；答案是 null 的欄位你也要寫 null）；你多出來的欄位不管。
//   CSV 最少要有 time、close、S、color 四欄。
// 全部相同、而且沒有缺檔時結束代碼 0，否則 1。
'use strict';
const fs = require('fs'), path = require('path');
const [G, Y] = process.argv.slice(2);
if (!G || !Y) { console.error('用法：node tools/compare.js <golden 資料夾> <你的輸出資料夾>'); process.exit(2); }
const TOL = 1e-9;
const close = (a, b) => a === b || Math.abs(a - b) <= TOL * Math.max(1, Math.abs(a), Math.abs(b));
const TEXT = new Set(['time', 'color', 'lastTime']);
const readCsv = f => {
    const lines = fs.readFileSync(f, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(l => l.length);
    const head = lines[0].split(',').map(s => s.trim());
    return { head, rows: lines.slice(1).map(l => { const c = l.split(','), o = {}; head.forEach((h, i) => { o[h] = (c[i] === undefined ? '' : c[i]).trim(); }); return o; }) };
};
let bad = 0, okFiles = 0, missing = [];
function cmpCsv(name) {
    const g = readCsv(path.join(G, name)), y = readCsv(path.join(Y, name));
    const cols = g.head.filter(h => y.head.includes(h));
    const skipped = g.head.filter(h => !y.head.includes(h));
    const errs = [];
    ['time', 'close', 'S', 'color'].forEach(k => { if (!y.head.includes(k)) errs.push('缺 ' + k + ' 欄（最少要有 time、close、S、color）'); });
    if (g.rows.length !== y.rows.length) errs.push(`列數不同：答案 ${g.rows.length}、你的 ${y.rows.length}`);
    const byTime = new Map(y.rows.map(r => [r.time, r]));
    let cells = 0;
    g.rows.forEach(gr => {
        const yr = byTime.get(gr.time);
        if (!yr) { if (errs.length < 12) errs.push(`你的輸出沒有 ${gr.time} 這一列`); else errs.push(''); return; }
        cols.forEach(k => {
            const a = gr[k], b = yr[k];
            cells++;
            let same;
            if (TEXT.has(k)) same = a === b;
            else if (a === '' || b === '') same = a === b;
            else same = close(Number(a), Number(b));
            if (!same) errs.push(errs.length < 12 ? `${gr.time} 的 ${k}：答案 ${a === '' ? '(空)' : a}、你的 ${b === '' ? '(空)' : b}` : '');
        });
    });
    const n = errs.length;
    if (n) { bad++; console.log(`✗ ${name}：${n} 處不同`); errs.filter(Boolean).forEach(e => console.log('    ' + e)); if (n > 12) console.log('    …其餘省略'); }
    else { okFiles++; console.log(`✓ ${name}：${g.rows.length} 列、${cols.length} 欄、${cells} 格全部相同` + (skipped.length ? `（你沒有輸出、所以沒比的欄位：${skipped.join(' ')}）` : '')); }
}
function cmpJson(name) {
    const g = JSON.parse(fs.readFileSync(path.join(G, name), 'utf8')), y = JSON.parse(fs.readFileSync(path.join(Y, name), 'utf8'));
    const errs = [];
    const walk = (a, b, p) => {
        if (a === null || typeof a !== 'object') {
            const same = (typeof a === 'number' && typeof b === 'number') ? close(a, b) : a === b;
            if (!same) errs.push(`${p}：答案 ${JSON.stringify(a)}、你的 ${JSON.stringify(b)}`);
            return;
        }
        if (b === null || typeof b !== 'object') { errs.push(`${p}：答案是物件／陣列，你的是 ${JSON.stringify(b)}`); return; }
        if (Array.isArray(a) && (!Array.isArray(b) || a.length !== b.length)) { errs.push(`${p}：陣列長度不同（答案 ${a.length}、你的 ${Array.isArray(b) ? b.length : '不是陣列'}）`); return; }
        Object.keys(a).forEach(k => walk(a[k], b[k], p ? p + '.' + k : k));
    };
    walk(g, y, '');
    if (errs.length) { bad++; console.log(`✗ ${name}：${errs.length} 處不同`); errs.slice(0, 12).forEach(e => console.log('    ' + e)); if (errs.length > 12) console.log('    …其餘省略'); }
    else { okFiles++; console.log(`✓ ${name}：全部相同`); }
}
fs.readdirSync(G).sort().forEach(name => {
    if (!fs.existsSync(path.join(Y, name))) { missing.push(name); return; }
    if (name.endsWith('.csv')) cmpCsv(name);
    else if (name.endsWith('.json')) cmpJson(name);
});
console.log(`\n相同 ${okFiles} 個檔案、不同 ${bad} 個、沒有交出來 ${missing.length} 個` + (missing.length ? `（${missing.join('、')}）` : ''));
process.exit(bad || missing.length || !okFiles ? 1 : 0);
