'use strict';
/*
  M15 · Эргэн хяналтын тайлан — детерминист шалгалт (server/followup_report.js) ба Rule Engine-д холбогдсон байдал.
  Ажиллуулах:  node --test tests/followup_report.test.js

  Хиймэл (нэргүй) тайлангаар туршина. Бодит тайлан (input/followup_test/*.docx) байвал сүүлийн тестүүд
  түүгээр нэмж туршина — тэдгээр файл git-д ордоггүй (хувийн мэдээлэлтэй).
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const FR = require('../server/followup_report');
const { runRules } = require('../server/rules');

const STATUS_ROWS = ['Хэрэгжсэн', 'Хагас хэрэгжсэн', 'Хэрэгжээгүй', 'Гүйцэтгэлийг дүгнэх шаардлагагүй'];
const DETAIL_HEAD = ['', 'Зөвлөмж', 'Нэгжийн тайлбар', 'Холбоотой файл', 'Аудиторын баталгаажуулалт', 'Биелэлт'];

/** Хиймэл эргэн хяналтын тайлан. units: [{name, recs: [[no, status, file]]}], override: хураангуй хүснэгтийн гар утга */
function report({ units, override = {}, text = null, title = '“ЖИШЭЭ” ГАЗРЫН АУДИТЫН ЭРГЭН ХЯНАЛТЫН ТАЙЛАН' }) {
  const key = { 'Хэрэгжсэн': 'impl', 'Хагас хэрэгжсэн': 'partial', 'Хэрэгжээгүй': 'not', 'Гүйцэтгэлийг дүгнэх шаардлагагүй': 'na' };
  const cnt = units.map(u => { const c = { impl: 0, partial: 0, not: 0, na: 0 }; u.recs.forEach(r => c[key[r[1]]]++); c.total = u.recs.length; return c; });
  const T = { impl: 0, partial: 0, not: 0, na: 0, total: 0 };
  cnt.forEach(c => Object.keys(T).forEach(k => { T[k] += c[k]; }));
  const rate = c => { const d = c.total - c.na; return d ? `${Math.round(((c.impl + 0.5 * c.partial) / d) * 10000) / 100}%` : '0%'; };
  const all = [...cnt, T];
  const val = (k, i) => override[`${k}:${i}`] ?? (k === 'rate' ? rate(all[i]) : String(all[i][k] || ''));
  const summary = [['Биелэлт', ...units.map(u => u.name), 'НИЙТ'],
    ...STATUS_ROWS.map(s => [s, ...all.map((_, i) => val(key[s], i))]),
    ['Нийт өгсөн зөвлөмжийн тоо:', ...all.map((_, i) => val('total', i))],
    ['Нийт оноо', ...all.map((_, i) => val('rate', i))]];
  const detail = [DETAIL_HEAD];
  for (const u of units) {
    detail.push([`${u.name}-т өгсөн зөвлөмж: (Зөвлөмжийг хэрэгжүүлэх хугацаа 2026.08.30)`, '', '', '', '', '']);
    for (const [no, st, file] of u.recs) detail.push([String(no), `Зөвлөмжийн бичвэр дугаар ${no} — журамд тусгаж мөрдүүлэх`, 'Тайлбар', file ?? 'файл.pdf', 'Баталгаажуулалт', st]);
  }
  return [
    { id: 'T1', kind: 'table', rows: [[title]] },
    { id: 'P1', kind: 'p', text: 'Тайлангийн дугаар: RX202699' },
    { id: 'P2', kind: 'p', text: text ?? `Өгсөн зөвлөмжийн тоо: ${units.map((u, i) => `${u.name}-т ${cnt[i].total} зөвлөмж`).join(' ')} Нийт зөвлөмжийн хэрэгжилт ${rate(T)}- тай байна.` },
    { id: 'T2', kind: 'table', rows: summary },
    { id: 'T3', kind: 'table', rows: detail },
  ];
}
const A = 'Хууль, комплайнсын газар', B = 'Санхүү бүртгэлийн газар';
const base = () => [{ name: A, recs: [[1, 'Хэрэгжсэн'], [2, 'Хагас хэрэгжсэн'], [3, 'Хэрэгжээгүй', '']] }, { name: B, recs: [[4, 'Хэрэгжсэн'], [5, 'Гүйцэтгэлийг дүгнэх шаардлагагүй']] }];
const rules = blocks => FR.checkFollowupReport(blocks, { reportFile: 'report.docx' });
const ids = r => r.issues.map(i => i.rule).sort();

test('тайлангийн төрлийг таних: эргэн хяналт, ердийн аудит, гараар сонгосон', () => {
  assert.equal(FR.detectReportType(report({ units: base() })), 'followup');
  assert.equal(FR.detectReportType([{ id: 'T1', kind: 'table', rows: [['“ЭРДЭНЭТ” САЛБАРЫН ЗЭЭЛИЙН АУДИТЫН ТАЙЛАН']] }]), 'branch');
  assert.equal(FR.detectReportType([{ id: 'P1', kind: 'p', text: 'САЛБАРЫН АУДИТЫН ТАЙЛАН' }], { report_type: 'followup' }), 'followup');
  assert.equal(FR.detectReportType(report({ units: base() }), { report_type: 'branch' }), 'branch');
});

test('төлөвийн ангилал: «Хагас хэрэгжсэн» нь хэрэгжсэн биш', () => {
  assert.equal(FR.statusOf('Хагас хэрэгжсэн'), 'partial');
  assert.equal(FR.statusOf('Хэрэгжээгүй'), 'not');
  assert.equal(FR.statusOf('Гүйцэтгэлийг дүгнэх шаардлагагүй'), 'na');
  assert.equal(FR.statusOf('Хэрэгжсэн'), 'impl');
  assert.equal(FR.statusOf('Ажиллаж байна'), 'unknown');
});

test('зөв тайлан: санал гаргахгүй, хувийг томьёогоор тооцно', () => {
  const r = rules(report({ units: base() }));
  assert.deepEqual(ids(r), []);
  const T = r.facts.followup_units.find(u => u.unit === 'НИЙТ');
  assert.equal(T.total, 5);
  assert.equal(T.rate_calc_pct, 62.5);   // (2 + 0.5) / (5 − 1)
  assert.equal(r.facts.followup_unique_recommendations, 5);
});

test('M15-08: нэг зөвлөмж хоёр нэгжид давхар тоологдсон, төлөв зөрүүтэй', () => {
  const u = base(); u[1].recs.push([2, 'Хэрэгжсэн']);
  const r = rules(report({ units: u }));
  const d = r.issues.find(i => i.rule === 'M15-08');
  assert.ok(d, 'давхардал илрээгүй');
  assert.equal(d.severity, 'R1');
  assert.match(d.issue, /төлөв нь зөрүүтэй/);
  assert.match(d.issue, /зөвлөмж 5, хүснэгтэд 6/);
  assert.equal(r.facts.followup_duplicates[0].no, '2');
});

test('M15-06: төлөвийн нийлбэр нийттэй таарахгүй (R1)', () => {
  const r = rules(report({ units: base(), override: { 'total:0': '4' } }));
  const i = r.issues.find(x => x.rule === 'M15-06' && /нийлбэр 3, нийт 4/.test(x.issue));
  assert.ok(i); assert.equal(i.severity, 'R1');
});

test('M15-07: хувь томьёотой таарахгүй (R2), текстийн хувь хүснэгттэй зөрсөн (R1)', () => {
  const r = rules(report({ units: base(), override: { 'rate:0': '70%' } }));
  assert.ok(r.issues.some(x => x.rule === 'M15-07' && x.severity === 'R2' && /тайланд 70%, тооцоогоор 50%/.test(x.issue)));
  const r2 = rules(report({ units: base(), text: 'Нийт зөвлөмжийн хэрэгжилт 80%- тай байна.' }));
  const t = r2.issues.find(x => x.rule === 'M15-07' && x.anchor === 'P2');
  assert.ok(t); assert.equal(t.severity, 'R1');
});

test('M15-06: дэлгэрэнгүй хүснэгт ба хураангуй зөрсөн', () => {
  const r = rules(report({ units: base(), override: { 'impl:0': '2', 'partial:0': '' } }));
  assert.ok(r.issues.some(x => x.rule === 'M15-06' && /Хураангуй ба дэлгэрэнгүй/.test(x.title)));
});

test('M15-03: нотлох файлгүй атлаа «Хэрэгжсэн»', () => {
  const u = base(); u[0].recs[0][2] = '—';
  const r = rules(report({ units: u }));
  const i = r.issues.find(x => x.rule === 'M15-03');
  assert.ok(i); assert.match(i.issue, /^1-р зөвлөмж/);
});

test('ишлэл бүр тухайн мөрийн бичвэрээс яг хуулбар (quote шалгалтад унахгүй)', () => {
  const u = base(); u[1].recs.push([2, 'Хэрэгжсэн']); u[0].recs[0][2] = '';
  const blocks = report({ units: u, override: { 'rate:0': '70%' } });
  const text = id => { const m = id.match(/^(T\d+)R(\d+)$/); if (!m) return blocks.find(b => b.id === id)?.text || ''; return blocks.find(b => b.id === m[1]).rows[m[2] - 1].join(' | '); };
  for (const it of rules(blocks).issues) if (it.quote) assert.ok(text(it.anchor).includes(it.quote), `${it.rule}: «${it.quote}» ${it.anchor}-д алга`);
});

test('Rule Engine: эргэн хяналтад салбарын тайлангийн шалгуур (хөтөлбөр, WP/EVD, RC код) хамаарахгүй', () => {
  const ctx = blocks => ({ doc: { blocks }, files: [{ category: 'report', name: 'r.docx' }], counts: { report: 1 }, sources: [], reportFile: 'r.docx', mask: true, extractedDir: '/nonexistent', audit: {} });
  const u = base(); u[1].recs.push([2, 'Хэрэгжсэн']);
  const f = runRules(ctx(report({ units: u })));
  assert.equal(f.report_type, 'followup');
  assert.equal(f.facts.report_type, 'followup');
  for (const r of ['G0-03', 'M06-01', 'M03-05']) assert.ok(!f.issues.some(i => i.rule === r), r);
  assert.ok(f.issues.some(i => i.rule === 'M15-08'));
  const branch = [{ id: 'T1', kind: 'table', rows: [['“ЖИШЭЭ” САЛБАРЫН ЗЭЭЛИЙН АУДИТЫН ТАЙЛАН']] }, { id: 'P1', kind: 'p', text: 'Олдворын шалтгаан нь хяналт сул.' }];
  const b = runRules(ctx(branch));
  assert.equal(b.report_type, 'branch');
  assert.ok(b.issues.some(i => i.rule === 'G0-03') && b.issues.some(i => i.rule === 'M06-01'));
  assert.ok(!b.issues.some(i => /^M15/.test(i.rule)));
});

// ---- Бодит жишиг тайлан (байвал) ----
const REAL = path.join(__dirname, '..', 'input', 'followup_test');
const realDoc = name => {
  const f = fs.existsSync(REAL) && fs.readdirSync(REAL).find(x => x.startsWith(name) && x.endsWith('.docx'));
  return f ? require('../server/extract').convertDocx(fs.readFileSync(path.join(REAL, f))) : null;
};
test('бодит S202605: тоо, хувь бүгд зөв — M15 санал 0', { skip: !realDoc('S202605') && 'input/followup_test/S202605*.docx алга' }, () => {
  const r = rules(realDoc('S202605').blocks);
  assert.deepEqual(ids(r), []);
  assert.equal(r.facts.followup_units.find(u => u.unit === 'НИЙТ').rate_calc_pct, 57.14);
});
test('бодит O202601: 5-р зөвлөмж давхар тоологдсон (22 ≠ 23)', { skip: !realDoc('O202601') && 'input/followup_test/O202601*.docx алга' }, () => {
  const r = rules(realDoc('O202601').blocks);
  const d = r.issues.find(i => i.rule === 'M15-08');
  assert.ok(d); assert.equal(r.facts.followup_unique_recommendations, 22); assert.equal(r.facts.followup_item_rows, 23);
  assert.equal(r.facts.followup_units.find(u => u.unit === 'НИЙТ').rate_calc_pct, 47.73);
});
