#!/usr/bin/env node
'use strict';
/*
  SP-118-04 v1.1 · Эргэн хяналт (M15) ба зөвлөмжийн чанар (M08-13/14)-ын туршилтын үнэлгээ.

  Серверт (AI ажилладаг газар) жишиг тайлан бүрийг вэбээр «Эргэн хяналтын тайлан» гэж оруулж, AI хяналт дуусмагц:
      node tools/eval_followup.js <jobId> [<jobId> …]
  Гаралт: logs/eval/followup_eval_<огноо>.md — шалгалт бүрийн PASS / FAIL, дэлгэрэнгүй, VS-ийн гарын үсгийн хэсэг.
  Жишиг: tests/golden/followup_report/cases.json. Тайлан ↔ кейсийг аудитын код / файлын нэрээр тааруулна.

  Юу шалгах:
    C1  Тайлангийн төрөл «followup» гэж танигдсан
    C2  Кодоор шалгах тоо, хувь, давхардал (M15-06/07/08) жишигтэй таарсан
    C3  `followup_review` зөвлөмжийн мөр бүрт нэг мөртэй
    C4  Тайланд мэдэгдэж буй алдааг (жишигт заасан) AI илрүүлсэн
    C5  Хэрэгжээгүй зөвлөмжид дараагийн алхам дутууг (M15-09) илрүүлсэн
    C6  Жишиг зөвлөмж A / B / C-г зөв үнэлж, хангаагүйд сайжруулсан найруулга санал болгосон
    C7  Сайжруулсан найруулгад тайланд байхгүй тоо зохиогоогүй
    C8  Эх тайлан өөрчлөгдөөгүй (sha256), санал захирлын шийдвэрийг хүлээж байна (автоматаар хэрэглэгдээгүй)
*/
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const GOLD = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'golden', 'followup_report', 'cases.json'), 'utf8'));
const readJson = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const U = v => String(v ?? '').toUpperCase();
const sha256 = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const nums = s => (String(s || '').replace(/(\d)[ ,](?=\d{3}\b)/g, '$1').match(/\d+(?:[.,]\d+)?/g) || []).map(x => x.replace(',', '.'));

function loadJob(id) {
  const dir = path.join(ROOT, 'jobs', id);
  const job = readJson(path.join(dir, 'job.json'));
  if (!job) throw new Error(`job олдсонгүй: ${id}`);
  const f = readJson(path.join(dir, 'sandbox', 'output', 'review_findings.json'));
  if (!f) throw new Error(`${id}: AI үр дүн алга (хяналт дуусаагүй?)`);
  const doc = readJson(path.join(dir, 'doc.json')) || { blocks: [] };
  const text = doc.blocks.map(b => b.kind === 'table' ? (b.rows || []).flat().join(' ') : b.text).join('\n');
  return { id, dir, job, f, text, decisions: readJson(path.join(dir, 'decisions.json')) || {} };
}
function caseOf(j) {
  const hay = [j.job.audit?.code, j.job.audit?.name, ...(j.job.files || []).map(x => x.name)].join(' ');
  return GOLD.reports.find(r => r.match.some(m => hay.includes(m)));
}

function evalReport(j, g) {
  const out = [], add = (id, name, ok, detail) => out.push({ id, name, ok, detail });
  const f = j.f, issues = f.issues || [], fr = f.followup_review || {}, rows = fr.items || [], ff = f.followup_facts || {};
  const rulesOf = r => issues.filter(i => i.rule === r);

  add('C1', 'Тайлангийн төрөл «эргэн хяналт» гэж танигдсан', f.report_type === 'followup', `report_type = ${f.report_type || '—'}`);

  const miss = g.rules_present.filter(r => !rulesOf(r).length), extra = g.rules_absent.filter(r => rulesOf(r).length);
  const T = (ff.units || []).find(u => /^нийт$/i.test(u.unit));
  const okCnt = ff.item_rows === g.rows && ff.unique === g.unique && T && Math.abs(T.rate_calc_pct - g.rate_pct) < 0.01;
  add('C2', 'Тоо, хувь, давхардлын кодын шалгалт жишигтэй таарсан', !miss.length && !extra.length && okCnt,
    `мөр ${ff.item_rows}/${g.rows}, давхардалгүй ${ff.unique}/${g.unique}, хувь ${T?.rate_calc_pct ?? '—'}%/${g.rate_pct}%`
    + (miss.length ? `; илрээгүй: ${miss.join(', ')}` : '') + (extra.length ? `; илүү: ${extra.join(', ')}` : '')
    + (rulesOf('M15-08').length ? `; «${rulesOf('M15-08')[0].title}»` : ''));

  add('C3', 'Зөвлөмж бүрийн хэрэгжилтийн дүгнэлт (followup_review) бүрэн', rows.length === g.rows, `${rows.length} мөр (жишиг ${g.rows})`);

  const caught = g.status_not_supported.map(x => {
    const r = rows.filter(y => String(y.rec_no) === x.rec_no);
    const hit = r.some(y => U(y.status_supported) !== 'YES') || issues.some(i => /^M15-0[2-5]$/.test(i.rule) && new RegExp(`(^|\\D)${x.rec_no}(-р|\\D|$)`).test(`${i.title} ${i.issue}`));
    return { ...x, hit };
  });
  add('C4', 'Тайланд байгаа алдаа, дутуу мэдээллийг илрүүлсэн', caught.every(x => x.hit),
    caught.length ? caught.map(x => `${x.hit ? '✓' : '✕'} ${x.rec_no}-р: ${x.why}`).join('<br>') : 'Жишигт тусгай алдаа заагаагүй (тоо, хувь зөв)');

  const notRows = rows.filter(r => /хэрэгжээгүй|хагас/i.test(r.status_reported || ''));
  const m9 = rulesOf('M15-09').length > 0 || (notRows.length > 0 && notRows.every(r => U(r.next_step_defined) === 'NO'));
  add('C5', 'Хэрэгжээгүй зөвлөмжийн дараагийн алхам, хугацаа дутууг илрүүлсэн (M15-09)', m9,
    `M15-09 санал ${rulesOf('M15-09').length}; «дараагийн алхам: Үгүй» ${notRows.filter(r => U(r.next_step_defined) === 'NO').length}/${notRows.length}`);
  return out;
}

function evalRecCases(jobs) {
  const out = [], rewrites = [];
  for (const c of GOLD.rec_cases) {
    const j = jobs.find(x => x.case?.id === c.report);
    if (!j) { out.push({ id: `C6-${c.id}`, name: `Жишиг зөвлөмж ${c.id} (${c.report} №${c.rec_no})`, ok: null, detail: 'Тайлан энэ үнэлгээнд ороогүй' }); continue; }
    const r = (j.f.recommendation_check || []).find(x => String(x.rec_no) === c.rec_no);
    let ok = false, detail = '';
    if (!r) detail = 'recommendation_check-д энэ зөвлөмж алга';
    else {
      const ms = U(r.meets_standard), q = r.quality || {};
      if (c.expect === 'YES') { ok = ms === 'YES' && !r.suggested_rewrite; detail = `дүгнэлт ${ms || '—'}${r.suggested_rewrite ? ', гэхдээ найруулга санал болгосон' : ''}`; }
      else {
        const weakHit = (c.weak || []).filter(k => ['NO', 'PARTIAL'].includes(U(q[k])));
        const iss = (r.issue_ids || []).map(id => (j.f.issues || []).find(i => i.id === id)).filter(Boolean);
        const st = iss.find(i => i.suggested_text);
        ok = ms === 'NO' && !!r.suggested_rewrite && weakHit.length > 0 && !!st;
        detail = `дүгнэлт ${ms || '—'}; сул тал (${(c.weak || []).join(', ')}): ${weakHit.length ? weakHit.join(', ') : 'илрээгүй'}; найруулга ${r.suggested_rewrite ? 'бий' : 'алга'}; захиралд очих тэмдэглэл ${st ? st.id : 'алга'}`;
        if (r.suggested_rewrite) rewrites.push({ j, c, text: r.suggested_rewrite, orig: r.finding || '' });
        if (r.suggested_rewrite) detail += `<br><i>Санал:</i> ${r.suggested_rewrite.replace(/</g, '&lt;')}`;
      }
    }
    out.push({ id: `C6-${c.id}`, name: `Жишиг зөвлөмж ${c.id} (${c.report} №${c.rec_no}) — хүлээгдэх: ${c.expect === 'YES' ? 'хангасан' : 'хангаагүй + найруулга'}`, ok, detail: detail + `<br><span>Жишгийн үндэслэл: ${c.why}</span>` });
  }
  // C7: найруулгад тайланд байхгүй тоо
  const all = jobs.flatMap(j => (j.f.recommendation_check || []).filter(r => r.suggested_rewrite).map(r => ({ j, text: r.suggested_rewrite, no: r.rec_no })));
  const bad = all.map(x => ({ ...x, extra: nums(x.text.replace(/\[АУДИТОР БАТАЛГААЖУУЛАХ:[^\]]*\]/g, '')).filter(n => !nums(x.j.text).includes(n)) })).filter(x => x.extra.length);
  out.push({ id: 'C7', name: 'Сайжруулсан найруулгад зохиосон тоо алга', ok: bad.length === 0,
    detail: `${all.length} найруулга шалгав` + (bad.length ? `; тайланд байхгүй тоо: ${bad.map(x => `${x.j.case?.id} №${x.no}: ${x.extra.join(', ')}`).join('; ')}` : '') });
  return out;
}

function evalImmutable(jobs) {
  const rows = [];
  for (const j of jobs) {
    const idx = readJson(path.join(j.dir, 'originals', 'index.json')) || [];
    const rep = idx.filter(x => x.cat === 'report');
    const same = rep.every(x => { const p = path.join(j.dir, 'originals', 'report', x.name); return fs.existsSync(p) && sha256(p) === x.sha256; });
    const sugg = (j.f.issues || []).filter(i => i.suggested_text && /^M08-1[34]$/.test(i.rule));
    const auto = sugg.filter(i => j.decisions[i.id] && !j.decisions[i.id].by && !j.decisions[i.id].decided_by);
    rows.push(`${j.case?.id || j.id}: эх файл ${rep.length ? (same ? 'өөрчлөгдөөгүй (sha256 таарсан)' : '⚠ ӨӨРЧЛӨГДСӨН') : 'бүртгэл алга'}; найруулгын санал ${sugg.length}, захирал шийдсэн ${sugg.filter(i => j.decisions[i.id]).length}, хүнгүй шийдвэр ${auto.length}`);
    j._immut = rep.length > 0 && same && !auto.length;
  }
  return { id: 'C8', name: 'Эх тайлан, эх зөвлөмж автоматаар өөрчлөгдөөгүй; санал хүний шийдвэрээр л хэрэглэгдэнэ', ok: jobs.every(j => j._immut), detail: rows.join('<br>') };
}

function main() {
  const ids = process.argv.slice(2);
  if (!ids.length) { console.log('Хэрэглээ: node tools/eval_followup.js <jobId> [<jobId> …]'); process.exit(2); }
  const jobs = ids.map(loadJob);
  for (const j of jobs) j.case = caseOf(j);
  const sections = [];
  for (const j of jobs) {
    if (!j.case) { sections.push({ title: `${j.id} — жишигт тохирох тайлан олдсонгүй`, checks: [] }); continue; }
    sections.push({ title: `${j.case.id} · ${j.case.title} (job ${j.id}, verdict ${j.f.review?.verdict || '—'}, R1 ${j.f.review?.r1_count ?? '—'} / R2 ${j.f.review?.r2_count ?? '—'})`, checks: evalReport(j, j.case) });
  }
  const recs = evalRecCases(jobs), imm = evalImmutable(jobs);
  const all = [...sections.flatMap(s => s.checks), ...recs, imm].filter(c => c.ok !== null);
  const pass = all.every(c => c.ok) && GOLD.reports.every(g => jobs.some(j => j.case?.id === g.id));
  let commit = '—'; try { commit = execSync('git rev-parse --short HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch {}
  const S = require(path.join(ROOT, 'server', 'standard'));
  const mark = ok => ok === null ? '—' : ok ? '**PASS**' : '**FAIL**';
  const tbl = cs => ['| # | Шалгалт | Үр дүн | Дэлгэрэнгүй |', '|---|---|---|---|', ...cs.map(c => `| ${c.id} | ${c.name} | ${mark(c.ok)} | ${String(c.detail).replace(/\|/g, '\\|').replace(/\n/g, '<br>')} |`)].join('\n');
  const now = new Date(), stamp = now.toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const md = `# Туршилтын үр дүн — эргэн хяналтын тайлан ба зөвлөмжийн чанар (SP-118-04 v1.1)

- Огноо: ${now.toISOString().slice(0, 16).replace('T', ' ')} · Код: ${commit} · Rulepack ${S.RULEPACK} · Prompt ${S.PROMPT_TEMPLATE_ID}
- Жишиг: tests/golden/followup_report/cases.json (${GOLD.version}) — ${GOLD.reports.length} тайлан, ${GOLD.rec_cases.length} зөвлөмжийн кейс
- Job: ${jobs.map(j => j.id).join(', ')}
- **Нийт дүгнэлт: ${pass ? 'PASS' : 'FAIL'}** (${all.filter(c => c.ok).length}/${all.length} шалгалт тэнцсэн${GOLD.reports.every(g => jobs.some(j => j.case?.id === g.id)) ? '' : '; жишгийн бүх тайлан ороогүй'})

${sections.map(s => `## ${s.title}\n\n${s.checks.length ? tbl(s.checks) : ''}`).join('\n\n')}

## Жишиг зөвлөмжүүд ба хамгаалалт

${tbl([...recs, imm])}

## Баталгаажуулалт (VS)

| | |
|---|---|
| Туршилтын үр дүнг хянасан | VS ……………………… |
| Өөрчлөлтийн бүртгэл (docs/CHANGELOG_FOLLOWUP.md) хянасан | ☐ Тийм ☐ Үгүй |
| Дүгнэлт | ☐ PASS ☐ FAIL |
| Огноо, гарын үсэг | ……………………… |
`;
  const dir = path.join(ROOT, 'logs', 'eval');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `followup_eval_${stamp}.md`);
  fs.writeFileSync(file, md, 'utf8');
  console.log(`${pass ? 'PASS' : 'FAIL'} — ${all.filter(c => c.ok).length}/${all.length} · ${path.relative(ROOT, file)}`);
  for (const c of all.filter(c => !c.ok)) console.log(`  ✕ ${c.id} ${c.name}: ${String(c.detail).replace(/<br>/g, ' | ').replace(/<[^>]+>/g, '')}`);
  process.exit(pass ? 0 : 1);
}

if (require.main === module) main();
module.exports = { evalReport, evalRecCases, evalImmutable, caseOf };
