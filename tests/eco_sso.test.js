'use strict';
/*
  «Eco-оор нэвтрэх» (server/eco_sso.js) — Eco-гийн имэйлийг агентын хэрэглэгчтэй тулгах.
  Ажиллуулах:  node --test tests/eco_sso.test.js
  Хамгаалалт: нууц түлхүүргүй / буруу түлхүүртэй толгойг огт тоохгүй, бүртгэлгүй / идэвхгүй / өөр домэйн → 403,
  эрхийг агент шийднэ, горим анхдагчаар унтраалттай.
*/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { ecoIdentity } = require('../server/eco_sso');

const SECRET = 'eco-test-secret-0123456789abcdef';
const users = { 'anujin.e': { username: 'anujin.e', name: 'Э.Анужин', role: 'admin' }, 'old.user': { username: 'old.user', name: 'Хуучин', role: 'auditor', disabled: true } };
const deps = { secret: SECRET, getUser: u => users[u] || null, normUser: u => String(u).trim().toLowerCase() };

test('нууц түлхүүр таарвал Eco-гийн имэйлийг агентын хэрэглэгч, эрхтэй нь тулгана', () => {
  const r = ecoIdentity({ 'x-eco-user': 'Anujin.E@netgroup.mn', 'x-eco-secret': SECRET }, deps);
  assert.equal(r.ok, true); assert.equal(r.user.username, 'anujin.e'); assert.equal(r.user.role, 'admin');
});
test('горим унтраалттай, түлхүүргүй, буруу эсвэл богино түлхүүртэй бол толгойг тоохгүй (null)', () => {
  assert.equal(ecoIdentity({ 'x-eco-user': 'anujin.e@netgroup.mn', 'x-eco-secret': SECRET }, { ...deps, secret: '' }), null);
  assert.equal(ecoIdentity({ 'x-eco-user': 'anujin.e@netgroup.mn' }, deps), null);
  assert.equal(ecoIdentity({ 'x-eco-user': 'anujin.e@netgroup.mn', 'x-eco-secret': SECRET + 'x' }, deps), null);
  assert.equal(ecoIdentity({ 'x-eco-user': 'anujin.e@netgroup.mn', 'x-eco-secret': 'short' }, { ...deps, secret: 'short' }), null);
});
test('бүртгэлгүй, идэвхгүй, өөр домэйн → татгалзана, шалтгаантай', () => {
  const nu = ecoIdentity({ 'x-eco-user': 'new.person@netgroup.mn', 'x-eco-secret': SECRET }, deps);
  assert.equal(nu.ok, false); assert.match(nu.msg, /бүртгэлгүй/);
  const dis = ecoIdentity({ 'x-eco-user': 'old.user@netgroup.mn', 'x-eco-secret': SECRET }, deps);
  assert.equal(dis.ok, false); assert.match(dis.msg, /идэвхгүй/);
  const dom = ecoIdentity({ 'x-eco-user': 'anujin.e@gmail.com', 'x-eco-secret': SECRET }, deps);
  assert.equal(dom.ok, false); assert.match(dom.msg, /домэйн/);
});

// ---- Сервертэй (бодит HTTP) ----
const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ar-eco-'));
const PORT = 19000 + Math.floor(Math.random() * 900);
let server;
const get = (p, h = {}) => fetch(`http://127.0.0.1:${PORT}${p}`, { headers: h });
before(async () => {
  const usersFile = path.join(TMP, 'users.json');
  process.env.AR_USERS_FILE = usersFile;
  const U = require('../server/users');
  U.addUser({ username: 'anujin.e', role: 'cae', name: 'Э.Анужин', password: 'Testpass123' });
  U.addUser({ username: 'aud.x', role: 'auditor', password: 'Testpass123' });
  for (const d of ['jobs', 'logs', 'archive', 'home']) fs.mkdirSync(path.join(TMP, d), { recursive: true });
  server = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js'), '--port', String(PORT)], {
    env: { ...process.env, AR_USERS_FILE: usersFile, AR_JOBS_DIR: path.join(TMP, 'jobs'), AR_LOGS_DIR: path.join(TMP, 'logs'), AR_ARCHIVE_DIR: path.join(TMP, 'archive'),
      USERPROFILE: path.join(TMP, 'home'), HOME: path.join(TMP, 'home'), HEFESTO_BOT_TOKEN: '', AR_ECO_SSO_SECRET: SECRET, AR_FRAME_ANCESTORS: "'self'" },
    stdio: ['ignore', 'pipe', 'pipe'] });
  for (let i = 0; i < 100; i++) { try { if ((await get('/api/auth-mode')).ok) break; } catch { /* асаж байна */ } await new Promise(r => setTimeout(r, 100)); }
});
after(() => { try { server.kill(); } catch { /* ignore */ } });

test('сервер: Eco-гийн толгойтой бол нууц үггүй нэвтэрч, агентын эрх (cae) ирнэ', async () => {
  const h = { 'X-Eco-User': 'anujin.e@netgroup.mn', 'X-Eco-Secret': SECRET };
  const mode = await (await get('/api/auth-mode', h)).json();
  assert.equal(mode.eco, true);
  const r = await get('/api/me', h); assert.equal(r.status, 200);
  const me = await r.json();
  assert.equal(me.user, 'anujin.e'); assert.equal(me.role, 'cae'); assert.equal(me.sso, 'eco');
});
test('сервер: түлхүүргүй / буруу түлхүүртэй имэйлийн толгой нэвтрүүлэхгүй (401)', async () => {
  assert.equal((await get('/api/me', { 'X-Eco-User': 'anujin.e@netgroup.mn' })).status, 401);
  assert.equal((await get('/api/me', { 'X-Eco-User': 'anujin.e@netgroup.mn', 'X-Eco-Secret': 'wrong-secret-wrong-secret-xx' })).status, 401);
  assert.equal((await (await get('/api/auth-mode', { 'X-Eco-User': 'anujin.e@netgroup.mn' })).json()).eco, false);
});
test('сервер: бүртгэлгүй имэйл → 403, шалтгаантай', async () => {
  const r = await get('/api/me', { 'X-Eco-User': 'nobody@netgroup.mn', 'X-Eco-Secret': SECRET });
  assert.equal(r.status, 403); assert.match((await r.json()).error, /бүртгэлгүй/);
});
test('сервер: эрхийг агент шийднэ — auditor админ хуудсанд хандахгүй', async () => {
  const r = await get('/api/users', { 'X-Eco-User': 'aud.x@netgroup.mn', 'X-Eco-Secret': SECRET });
  assert.equal(r.status, 403);
});
test('сервер: AR_FRAME_ANCESTORS=\'self\' үед Eco-гийн iframe-д нээгдэнэ', async () => {
  const r = await get('/');
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  assert.equal(r.headers.get('x-frame-options'), 'SAMEORIGIN');
});
