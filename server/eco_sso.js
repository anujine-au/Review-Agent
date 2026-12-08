'use strict';
/*
  «Eco-оор нэвтрэх» — Eco-д нэвтэрсэн имэйлийг Review agent-ийн хэрэглэгчтэй тулгах (2026-12-08).

  Eco өөрийн хуулбараа /report-review/ дээр ажиллуулдаг. Eco-гийн reverse proxy (Caddy / nginx) хүсэлт бүрт:
      X-Eco-User:   anujin.e@netgroup.mn       ← Eco-гийн баталгаажуулсан имэйл
      X-Eco-Secret: <AR_ECO_SSO_SECRET-тэй ижил> ← Eco ба агентын дундын нууц түлхүүр
  толгойг нэмнэ. Агент:
    - AR_ECO_SSO_SECRET тохируулаагүй бол энэ горим бүрэн унтраалттай (толгойг огт тоохгүй);
    - нууц түлхүүр таарахгүй / байхгүй бол толгойг тоохгүй — ердийн нэвтрэлт (нэр, нууц үг) хэвээр;
    - имэйл нь AR_ECO_SSO_DOMAIN (анхдагч netgroup.mn) домэйнтэй, агентад бүртгэлтэй, идэвхтэй хэрэглэгч бол
      тэр хэрэглэгчийн агент дахь эрхээр нэвтрүүлнэ (эрхийг Eco биш агентын «Хэрэглэгчид» хуудас шийднэ);
    - бүртгэлгүй / идэвхгүй бол оруулахгүй (403, шалтгаантай). Хэрэглэгчийг автоматаар үүсгэхгүй.
  Нэвтрэх нэр = имэйлийн @-ийн өмнөх хэсэг (users.js normUser: anujin.e@netgroup.mn → anujin.e).
*/
const crypto = require('crypto');

function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

/**
 * @returns null — Eco-гийн толгой алга эсвэл горим унтраалттай (ердийн нэвтрэлт);
 *          { ok: true, user, email } — нэвтрүүлнэ; { ok: false, email, msg } — татгалзана.
 */
function ecoIdentity(headers, { secret = process.env.AR_ECO_SSO_SECRET || '', domain = process.env.AR_ECO_SSO_DOMAIN || 'netgroup.mn', getUser, normUser } = {}) {
  if (!secret || String(secret).length < 24) return null;   // богино түлхүүрийг хүлээн авахгүй
  const sec = headers['x-eco-secret'], raw = headers['x-eco-user'];
  if (!sec || !raw || !safeEqual(sec, secret)) return null;
  const email = String(raw).trim().toLowerCase().slice(0, 120);
  const dom = String(domain).trim().toLowerCase().replace(/^@/, '');
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+$/.test(email) || !email.endsWith('@' + dom)) return { ok: false, email, msg: `Eco-гийн данс (${email}) ${dom} домэйных биш тул Review agent-д нэвтрэх боломжгүй.` };
  const username = normUser(email.slice(0, -(dom.length + 1)));
  const u = getUser(username);
  if (!u) return { ok: false, email, msg: `Таны Eco данс (${email}) Review agent-д бүртгэлгүй байна. Агентын админд «${username}» нэрээр бүртгүүлэхийг хүснэ үү.` };
  if (u.disabled) return { ok: false, email, msg: `Review agent дахь «${username}» эрх идэвхгүй болсон байна. Агентын админд хандана уу.` };
  return { ok: true, email, user: u };
}

module.exports = { ecoIdentity, safeEqual };
