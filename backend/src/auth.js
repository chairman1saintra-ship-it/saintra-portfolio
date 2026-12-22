// كلمات المرور (scrypt) وجلسات الدخول (رمز موقّع HMAC-SHA256).
import { scryptSync, randomBytes, timingSafeEqual, createHmac } from 'node:crypto';

const N = 16384, KEYLEN = 64;
export function hashPassword(pw) {
  const salt = randomBytes(16);
  const hash = scryptSync(String(pw), salt, KEYLEN, { N });
  return `scrypt$${N}$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}
export function verifyPassword(pw, stored) {
  const [alg, n, s, h] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !s || !h) return false;
  const want = Buffer.from(h, 'base64url');
  const got = scryptSync(String(pw), Buffer.from(s, 'base64url'), want.length, { N: Number(n) });
  return got.length === want.length && timingSafeEqual(got, want);
}
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const sig = (data, secret) => createHmac('sha256', secret).update(data).digest('base64url');
export function signToken(payload, secret, ttlHours = 12) {
  const body = b64({ ...payload, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + Math.round(ttlHours * 3600) });
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  return `${head}.${body}.${sig(head + '.' + body, secret)}`;
}
export function verifyToken(token, secret) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const expect = Buffer.from(sig(parts[0] + '.' + parts[1], secret)), got = Buffer.from(parts[2]);
  if (expect.length !== got.length || !timingSafeEqual(expect, got)) return null;
  try { const p = JSON.parse(Buffer.from(parts[1], 'base64url').toString()); return p.exp > Date.now() / 1000 ? p : null; } catch { return null; }
}
