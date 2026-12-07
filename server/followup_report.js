'use strict';
/*
  M15 · Эргэн хяналтын тайлан (DOC-1912 §6.6, §10, §11, §12) — детерминист (AI-гүй) хэсэг.

  1. Тайлангийн төрлийг таних: «эргэн хяналт», «зөвлөмжийн хэрэгжилт», «follow-up» → 'followup', бусад нь 'branch'.
  2. Хураангуй хүснэгт (мөр = төлөв, багана = нэгж + НИЙТ) ба дэлгэрэнгүй хүснэгт (нэгж бүрийн хэсэг, мөр = зөвлөмж)-ийг
     уншиж дараахыг тулгана:
       M15-06  нэгж бүрийн төлөвийн нийлбэр = «Нийт өгсөн зөвлөмжийн тоо»; НИЙТ багана = нэгжүүдийн нийлбэр;
               дэлгэрэнгүй хүснэгтийн тоо = хураангуй хүснэгт; догол мөрөнд бичсэн нэгжийн зөвлөмжийн тоо = хүснэгт
       M15-07  хэрэгжилтийн хувь = (Хэрэгжсэн + 0.5 × Хагас) / (Нийт − Дүгнэх шаардлагагүй); текстэд бичсэн хувь = хүснэгт
       M15-08  нэг зөвлөмж (дугаар эсвэл ижил бичвэр) хоёр нэгжид давхар тоологдсон
       M15-03  «Хэрэгжсэн» гэж дүгнэсэн атлаа нотлох файл хоосон (DOC-1912 §11.2)
       M15-02  төлөв нь зөвшөөрөгдсөн 4 ангиллын аль нь ч биш
  Гаралт: { issues, facts } — facts нь LLM-д «баталгаажсан баримт» болж очно (дахин тоолуулахгүй).
*/

const MAX_QUOTE_WORDS = 25;

const clean = s => String(s || '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
const norm = s => clean(s).toLowerCase().replace(/[«»“”"'’]/g, '').replace(/\s*-\s*т\s*(өгсөн.*)?$/, '').replace(/[.:,;]+$/, '').trim();

/* ---------- Тайлангийн төрөл ---------- */
const FOLLOWUP_RE = /эргэн\s+хяналт|зөвлөмжийн\s+хэрэгжилт(ийн)?\s+(хяналт|тайлан)|follow[\s-]?up\s+(audit|report|review)/i;

function textsOf(blocks, n = 40) {
  return (blocks || []).slice(0, n).flatMap(b => b.kind === 'table' ? (b.rows || []).flat() : [b.text]).map(clean).filter(Boolean);
}

/** 'followup' | 'branch'. Маягтанд гараар сонгосныг (audit.report_type) давуу үзнэ. */
function detectReportType(blocks, audit = {}) {
  const forced = String(audit.report_type || '').toLowerCase();
  if (forced === 'followup' || forced === 'branch') return forced;
  const head = textsOf(blocks, 40);
  const title = head.find(t => t.length >= 10 && t.length <= 400 && /АУДИТ|ТАЙЛАН/i.test(t));
  if (title && FOLLOWUP_RE.test(title)) return 'followup';
  if (head.slice(0, 15).some(t => FOLLOWUP_RE.test(t) && t.length <= 400)) return 'followup';
  if (FOLLOWUP_RE.test(String(audit.name || ''))) return 'followup';
  return 'branch';
}

/* ---------- Төлөв ---------- */
const STATUS_MN = { impl: 'Хэрэгжсэн', partial: 'Хагас хэрэгжсэн', not: 'Хэрэгжээгүй', na: 'Дүгнэх шаардлагагүй' };
function statusOf(s) {
  const t = clean(s).toLowerCase();
  if (!t) return null;
  if (/хагас|хэсэгчлэн|partial|явцад/.test(t)) return 'partial';
  if (/хэрэгжээгүй|биелээгүй|хийгдээгүй|not\s+implemented|\bopen\b/.test(t)) return 'not';
  if (/шаардлагагүй|хамааралгүй|хүчингүй|n\/a|not\s+applicable/.test(t)) return 'na';
  if (/хэрэгжсэн|биелсэн|хаагдсан|implemented|closed/.test(t)) return 'impl';
  return 'unknown';
}
const numOf = s => { const m = clean(s).replace(',', '.').match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : null; };
const pct = c => { const den = c.total - c.na; return den > 0 ? Math.round(((c.impl + 0.5 * c.partial) / den) * 10000) / 100 : null; };
const pctSimple = c => c.total > 0 ? Math.round((c.impl / c.total) * 10000) / 100 : null;
const fmtPct = v => v === null || v === undefined ? '—' : `${String(Math.round(v * 100) / 100).replace(/\.0+$/, '')}%`;

function quoteOf(text) {
  const w = clean(text).split(' ');
  return w.slice(0, MAX_QUOTE_WORDS).join(' ');
}

/* ---------- Хүснэгт таних ---------- */
// Хураангуй: эхний баганад «Хэрэгжсэн», «Хэрэгжээгүй» гэсэн мөрүүдтэй
function findSummary(blocks) {
  for (const b of blocks || []) {
    if (b.kind !== 'table' || !(b.rows || []).length) continue;
    const first = b.rows.map(r => clean(r[0]).toLowerCase());
    const ri = first.findIndex(t => statusOf(t) === 'impl' && t.length < 30);
    const rn = first.findIndex(t => statusOf(t) === 'not' && t.length < 30);
    if (ri < 0 || rn < 0) continue;
    const header = b.rows[0].map(clean);
    const cols = header.map((h, i) => ({ i, name: h })).filter(c => c.i > 0 && c.name);
    if (!cols.length) continue;
    const rows = { status: {}, total: null, score: null };
    b.rows.forEach((r, k) => {
      if (k === 0) return;
      const label = clean(r[0]).toLowerCase();
      const st = label.length < 40 ? statusOf(label) : null;
      if (/нийт.*(тоо|зөвлөмж)/.test(label)) rows.total = k;
      else if (/оноо|хувь|%|score/.test(label)) rows.score = k;
      else if (st && st !== 'unknown') rows.status[st] = k;
    });
    return { block: b, cols, rows };
  }
  return null;
}

// Дэлгэрэнгүй: толгойд «Зөвлөмж» ба «Биелэлт/Төлөв/Хэрэгжилт»
function findDetail(blocks) {
  for (const b of blocks || []) {
    if (b.kind !== 'table' || (b.rows || []).length < 2) continue;
    const head = b.rows[0].map(c => clean(c).toLowerCase());
    const rec = head.findIndex(h => /^зөвлөмж/.test(h));
    let st = head.findIndex(h => /биелэлт|төлөв|статус|хэрэгжилт|дүгнэлт$/.test(h));
    if (rec < 0 || st < 0) continue;
    const ev = head.findIndex(h => /файл|нотлох|нотолгоо|хавсралт/.test(h));
    const verify = head.findIndex(h => /баталгаажуулалт|аудиторын/.test(h));
    const items = [];
    let unit = '', deadline = '';
    b.rows.forEach((r, k) => {
      if (k === 0) return;
      const c0 = clean(r[0]), rest = r.slice(1).map(clean).filter(Boolean);
      const sec = c0.match(/^(.+?)\s*-\s*т\s+өгсөн\s+зөвлөмж/i) || (!rest.length && c0.length > 3 && !/^\d+$/.test(c0) ? [null, c0.replace(/[:：].*$/, '')] : null);
      if (sec && !/^\d+$/.test(c0)) {
        unit = clean(sec[1]);
        const d = c0.match(/(\d{4})\.(\d{2})\.(\d{2})/g);
        deadline = d ? d.join(', ') : '';
        return;
      }
      if (!/^\d{1,3}\.?$/.test(c0)) return;
      items.push({ no: c0.replace('.', ''), unit, deadline, row: k, anchor: `${b.id}R${k + 1}`, text: clean(r[rec]), statusText: clean(r[st]),
        status: statusOf(r[st]), evidence: ev >= 0 ? clean(r[ev]).replace(/^[—–-]$/, '') : null, verify: verify >= 0 ? clean(r[verify]) : '' });
    });
    if (items.length) return { block: b, items };
  }
  return null;
}

/* ---------- Шалгалт ---------- */
function checkFollowupReport(blocks, ctx = {}) {
  const R = ctx.reportFile || '';
  const issues = [];
  const mk = f => ({
    id: null, severity: 'R2', module: 'M15', confidence: 'High', category: 'FOLLOWUP', anchor: null, quote: '', title: '', issue: '',
    why_it_matters: '', evidence: [], required_action: '', suggested_text: '', impacts: [], resolution_check: '', draft_source: false,
    origin: 'rule_engine', source: 'DOC-1912 §10–11', ...f });
  const ev = (anchor, detail) => ({ file: R, anchor, source: `${R} › ${anchor}`, detail: String(detail).slice(0, 160) });

  const sum = findSummary(blocks), det = findDetail(blocks);
  const facts = { report_type: 'followup', followup_summary_table: sum ? sum.block.id : null, followup_detail_table: det ? det.block.id : null };

  // --- Хураангуй хүснэгт ---
  const units = {};
  if (sum) {
    const { block: b, cols, rows } = sum;
    const cell = (k, i) => k === null || k === undefined ? '' : clean((b.rows[k] || [])[i]);
    for (const c of cols) {
      const v = k => numOf(cell(k, c.i)) || 0;
      units[c.name] = { name: c.name, col: c.i, impl: v(rows.status.impl), partial: v(rows.status.partial), not: v(rows.status.not), na: v(rows.status.na),
        total: rows.total !== null ? numOf(cell(rows.total, c.i)) : null, score_stated: rows.score !== null ? numOf(cell(rows.score, c.i)) : null };
    }
    const names = Object.keys(units);
    const totalCol = names.find(n => /^нийт$|^бүгд$|^total$/i.test(n));
    // a. нэгж бүрийн төлөвийн нийлбэр = нийт
    const sumBad = [];
    for (const u of Object.values(units)) {
      u.sum = u.impl + u.partial + u.not + u.na;
      if (u.total !== null && u.sum !== u.total) sumBad.push(u);
      u.score_calc = pct({ ...u, total: u.total ?? u.sum });
    }
    if (sumBad.length) {
      const u = sumBad[0];
      issues.push(mk({ rule: 'M15-06', severity: 'R1', category: 'NUMERIC_MISMATCH', anchor: `${b.id}R${rows.total + 1}`, quote: quoteOf(cell(rows.total, 0)),
        title: 'Төлөвийн тоо нийт зөвлөмжтэй таарахгүй',
        issue: sumBad.map(x => `${x.name}: төлөвүүдийн нийлбэр ${x.sum}, нийт ${x.total}`).join('; ') + '.',
        why_it_matters: 'Хэрэгжилтийн хувь буруу тооцоологдож, удирдлагад буруу дүр зураг очно.',
        required_action: 'Төлөв бүрийн тоог дэлгэрэнгүй хүснэгтээс дахин тоолж, нийтийг залруулах.',
        evidence: sumBad.slice(0, 6).map(x => ev(`${b.id}R${rows.total + 1}`, `${x.name}: ${x.impl}+${x.partial}+${x.not}+${x.na}=${x.sum} ≠ ${x.total}`)),
        resolution_check: 'Багана бүрт төлөвүүдийн нийлбэр нийттэй тэнцэх эсэх.', source: 'DOC-1912 §10.3; GIAS 11.2' }));
    }
    // b. НИЙТ багана = нэгжүүдийн нийлбэр
    if (totalCol) {
      const T = units[totalCol], parts = names.filter(n => n !== totalCol).map(n => units[n]);
      const bad = ['impl', 'partial', 'not', 'na', 'total'].filter(k => T[k] !== null && parts.reduce((s, u) => s + (u[k] || 0), 0) !== T[k]);
      if (bad.length) {
        const k = bad[0], label = { impl: STATUS_MN.impl, partial: STATUS_MN.partial, not: STATUS_MN.not, na: STATUS_MN.na, total: 'Нийт' };
        issues.push(mk({ rule: 'M15-06', severity: 'R1', category: 'NUMERIC_MISMATCH', anchor: `${b.id}R${(k === 'total' ? rows.total : rows.status[k]) + 1}`,
          quote: quoteOf(cell(k === 'total' ? rows.total : rows.status[k], 0)), title: '«НИЙТ» багана нэгжүүдийн нийлбэртэй таарахгүй',
          issue: bad.map(x => `${label[x]}: нэгжүүдийн нийлбэр ${parts.reduce((s, u) => s + (u[x] || 0), 0)}, НИЙТ ${T[x]}`).join('; ') + '.',
          why_it_matters: 'Нэгтгэсэн дүн буруу бол тайлангийн гол үзүүлэлт найдваргүй болно.',
          required_action: '«НИЙТ» баганыг нэгжүүдийн тоогоор дахин нэмж залруулах.', resolution_check: '«НИЙТ» багана нийлбэртэй тэнцэх эсэх.', source: 'GIAS 11.2' }));
      }
    }
    // c. хэрэгжилтийн хувь
    if (rows.score !== null) {
      const off = Object.values(units).filter(u => u.score_stated !== null && u.score_calc !== null
        && Math.abs(u.score_stated - u.score_calc) > 0.05 && Math.abs(u.score_stated - (pctSimple({ ...u, total: u.total ?? u.sum }) ?? -99)) > 0.05);
      if (off.length) issues.push(mk({ rule: 'M15-07', severity: 'R2', category: 'NUMERIC_MISMATCH', anchor: `${b.id}R${rows.score + 1}`, quote: quoteOf(cell(rows.score, 0)),
        title: 'Хэрэгжилтийн хувь томьёотой таарахгүй',
        issue: off.map(u => `${u.name}: тайланд ${fmtPct(u.score_stated)}, тооцоогоор ${fmtPct(u.score_calc)}`).join('; ') + '.',
        why_it_matters: 'Нэгж хоорондын харьцуулалт, Аудитын хороонд тайлагнах хувь буруу болно.',
        required_action: 'Хувийг (Хэрэгжсэн + 0.5 × Хагас) / (Нийт − Дүгнэх шаардлагагүй) томьёогоор дахин тооцох.',
        evidence: off.slice(0, 6).map(u => ev(`${b.id}R${rows.score + 1}`, `${u.name}: (${u.impl}+0.5×${u.partial})/(${u.total ?? u.sum}−${u.na}) = ${fmtPct(u.score_calc)}`)),
        resolution_check: 'Хувь бүр томьёотой тэнцэх эсэх.', source: 'ДАГ-ын эргэн хяналтын тайлангийн загвар' }));
    }
    facts.followup_units = Object.values(units).map(u => ({ unit: u.name, implemented: u.impl, partial: u.partial, not_implemented: u.not, not_assessed: u.na,
      total: u.total, rate_stated_pct: u.score_stated, rate_calc_pct: u.score_calc }));
    facts.followup_rate_formula = '(Хэрэгжсэн + 0.5 × Хагас хэрэгжсэн) / (Нийт − Дүгнэх шаардлагагүй)';
  }

  // d. догол мөрийн тоо, хувь ↔ хүснэгт
  const totalU = Object.values(units).find(u => /^нийт$|^бүгд$/i.test(u.name));
  for (const b of (blocks || []).filter(x => x.kind !== 'table')) {
    const t = clean(b.text);
    const mp = t.match(/хэрэгжилт\D{0,20}?(\d{1,3}(?:[.,]\d{1,2})?)\s*%/i);
    if (mp && totalU && totalU.score_stated !== null && Math.abs(Number(mp[1].replace(',', '.')) - totalU.score_stated) > 0.05) {
      issues.push(mk({ rule: 'M15-07', severity: 'R1', category: 'NUMERIC_MISMATCH', anchor: b.id, quote: quoteOf(t.slice(Math.max(0, mp.index - 40))).split(' ').slice(0, MAX_QUOTE_WORDS).join(' '),
        title: 'Хураангуйн хувь хүснэгттэй таарахгүй', issue: `Текстэд ${mp[1]}%, хүснэгтийн «НИЙТ» ${fmtPct(totalU.score_stated)}.`,
        why_it_matters: 'Уншигч хоёр өөр хэрэгжилтийн хувь харна.', required_action: 'Текст ба хүснэгтийн хувийг нэг болгох.', source: 'GIAS 11.2' }));
    }
    for (const m of t.matchAll(/([А-ЯӨҮЁа-яөүё ,]{4,80}?газар)\s*-\s*т\s+(\d{1,3})\s+зөвлөмж/g)) {
      const u = Object.values(units).find(x => norm(x.name) === norm(m[1]) || norm(m[1]).endsWith(norm(x.name)));
      if (u && u.total !== null && Number(m[2]) !== u.total) {
        issues.push(mk({ rule: 'M15-06', severity: 'R2', category: 'NUMERIC_MISMATCH', anchor: b.id, quote: quoteOf(t.slice(m.index)),
          title: 'Нэгжийн зөвлөмжийн тоо хүснэгттэй зөрсөн', issue: `${u.name}: текстэд ${m[2]}, хүснэгтэд ${u.total}.`,
          why_it_matters: 'Нэгжид өгсөн зөвлөмжийн тоо тодорхойгүй болно.', required_action: 'Текст ба хүснэгтийн тоог нэг болгох.', source: 'GIAS 11.2' }));
      }
    }
  }

  // --- Дэлгэрэнгүй хүснэгт ---
  if (det) {
    const { block: b, items } = det;
    facts.followup_items = items.map(i => ({ no: i.no, unit: i.unit, deadline: i.deadline, status: i.status ? STATUS_MN[i.status] || 'Тодорхойгүй' : 'Хоосон',
      has_evidence_file: i.evidence === null ? null : !!i.evidence, anchor: i.anchor }));
    // e. давхар тоолсон зөвлөмж
    const byNo = new Map(), byText = new Map();
    for (const it of items) {
      if (!byNo.has(it.no)) byNo.set(it.no, []);
      byNo.get(it.no).push(it);
      const k = norm(it.text).slice(0, 160);
      if (k.length >= 30) { if (!byText.has(k)) byText.set(k, []); byText.get(k).push(it); }
    }
    const dups = [...byNo.values()].filter(a => new Set(a.map(x => x.unit)).size > 1);
    for (const a of byText.values()) if (new Set(a.map(x => x.no)).size > 1 && !dups.some(d => d.includes(a[0]))) dups.push(a);
    const unique = new Set(items.map(i => i.no)).size;
    facts.followup_item_rows = items.length;
    facts.followup_unique_recommendations = unique;
    facts.followup_duplicates = dups.map(a => ({ no: a[0].no, units: a.map(x => x.unit), statuses: a.map(x => STATUS_MN[x.status] || x.statusText), anchors: a.map(x => x.anchor) }));
    for (const a of dups) {
      const diff = new Set(a.map(x => x.status)).size > 1;
      issues.push(mk({ rule: 'M15-08', severity: 'R1', category: 'NUMERIC_MISMATCH', anchor: a[1].anchor, quote: quoteOf(a[1].text),
        title: `${a[0].no}-р зөвлөмж давхар тоологдсон`,
        issue: `Нэг зөвлөмж ${a.map(x => `«${x.unit}» (${STATUS_MN[x.status] || x.statusText})`).join(', ')}-д тус бүр орсон${diff ? ', төлөв нь зөрүүтэй' : ''}. `
          + `Давхардлыг хасвал зөвлөмж ${unique}, хүснэгтэд ${items.length}.`,
        why_it_matters: 'Нийт зөвлөмжийн тоо ба хэрэгжилтийн хувь хэт өндөр эсвэл бага гарч, нэгжийн хариуцлага бүрхэг болно.',
        required_action: 'Зөвлөмжийг хариуцах нэг нэгжид хамааруулж (эсвэл хамтын гэж тэмдэглэж), нэг төлөвтэй болгоод тоо, хувийг дахин тооцох.',
        evidence: a.map(x => ev(x.anchor, `${x.unit}: ${x.statusText}`)), resolution_check: 'Зөвлөмж бүр нэг л удаа тоологдсон эсэх.', source: 'DOC-1912 §9.2; DOC-1906' }));
    }
    // f. дэлгэрэнгүй ↔ хураангуй
    if (sum) {
      const tally = new Map();
      for (const it of items) {
        const key = norm(it.unit);
        if (!tally.has(key)) tally.set(key, { impl: 0, partial: 0, not: 0, na: 0, unknown: 0, total: 0, unit: it.unit });
        const t = tally.get(key); t.total++; if (it.status) t[it.status]++;
      }
      const mism = [];
      for (const u of Object.values(units)) {
        if (/^нийт$|^бүгд$/i.test(u.name)) continue;
        const t = tally.get(norm(u.name)) || [...tally.values()].find(x => norm(x.unit).includes(norm(u.name)) || norm(u.name).includes(norm(x.unit)));
        if (!t) continue;
        const d = ['impl', 'partial', 'not', 'na'].filter(k => t[k] !== u[k]);
        if (d.length) mism.push(`${u.name}: ${d.map(k => `${STATUS_MN[k]} — хүснэгтэд ${u[k]}, дэлгэрэнгүйд ${t[k]}`).join(', ')}`);
      }
      if (mism.length) issues.push(mk({ rule: 'M15-06', severity: 'R1', category: 'NUMERIC_MISMATCH', anchor: sum.block.id, quote: '',
        title: 'Хураангуй ба дэлгэрэнгүй хүснэгт зөрсөн', issue: mism.slice(0, 4).join('; ') + '.',
        why_it_matters: 'Аль тоо зөв болохыг уншигч тодорхойлж чадахгүй.', required_action: 'Хураангуй хүснэгтийг зөвлөмж бүрийн төлөвөөс дахин тоолж бөглөх.', source: 'GIAS 11.2' }));
    }
    // g. нотолгоогүй «хэрэгжсэн»
    const noEv = items.filter(i => i.status === 'impl' && i.evidence !== null && !i.evidence);
    if (noEv.length) issues.push(mk({ rule: 'M15-03', severity: 'R2', category: 'EVIDENCE', anchor: noEv[0].anchor, quote: quoteOf(noEv[0].text),
      title: 'Нотлох файлгүй атлаа «Хэрэгжсэн»', issue: `${noEv.map(i => `${i.no}-р`).join(', ')} зөвлөмжийг хэрэгжсэн гэж дүгнэсэн боловч нотлох файл хоосон байна.`,
      why_it_matters: 'Нотолгоогоор баталгаажаагүй удирдлагын мэдэгдэл хаалтын үндэслэл болохгүй.',
      required_action: 'Нотлох баримтыг хавсаргах эсвэл төлөвийг «Хэрэгжээгүй / Хагас» болгох.', evidence: noEv.slice(0, 6).map(i => ev(i.anchor, `${i.no}: ${i.unit}`)),
      resolution_check: '«Хэрэгжсэн» мөр бүр нотлох файлтай эсэх.', source: 'DOC-1912 §11.1–11.2' }));
    // h. тодорхойгүй төлөв
    const unk = items.filter(i => i.status === 'unknown' || i.status === null);
    if (unk.length) issues.push(mk({ rule: 'M15-02', severity: 'R3', category: 'FOLLOWUP', anchor: unk[0].anchor, quote: quoteOf(unk[0].statusText || unk[0].text),
      title: 'Хэрэгжилтийн төлөв тодорхойгүй', issue: `${unk.map(i => `${i.no}-р`).join(', ')} зөвлөмжийн төлөв 4 ангиллын (Хэрэгжсэн, Хагас, Хэрэгжээгүй, Дүгнэх шаардлагагүй) аль нь ч биш.`,
      why_it_matters: 'Хувийг зөв тооцох боломжгүй.', required_action: 'Төлөвийг 4 ангиллын нэгээр бичих.', source: 'DOC-1912 §6.6' }));
  }
  if (!sum) facts.followup_summary_note = 'Хэрэгжилтийн хураангуй хүснэгт (мөр = төлөв, багана = нэгж) олдсонгүй — тоог AI шалгана.';
  if (!det) facts.followup_detail_note = 'Зөвлөмж бүрийн хэрэгжилтийн хүснэгт олдсонгүй — AI шалгана.';
  return { issues, facts };
}

const CHECKED_RULES = ['M15-02', 'M15-03', 'M15-06', 'M15-07', 'M15-08'];

module.exports = { detectReportType, checkFollowupReport, statusOf, findSummary, findDetail, CHECKED_RULES, FOLLOWUP_RE };

if (require.main === module) {
  const fs = require('fs');
  const doc = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  console.log('type:', detectReportType(doc.blocks));
  const r = checkFollowupReport(doc.blocks, { reportFile: 'report.docx' });
  for (const it of r.issues) console.log(`${it.severity}\t${it.rule}\t${it.anchor}\t${it.title}\t| ${it.issue}\t| q=${it.quote.slice(0, 60)}`);
  console.log(JSON.stringify({ ...r.facts, followup_items: (r.facts.followup_items || []).length }, null, 1));
}
