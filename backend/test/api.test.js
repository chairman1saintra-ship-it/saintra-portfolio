// اختبارات الواجهة: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, migrate } from '../src/db.js';
import { createApp, bootstrap } from '../src/app.js';

const seed = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'seed', 'default-data.json'), 'utf8'));
let server, base, token, site;
const PASS = 'test-password-' + Math.random().toString(36).slice(2);
const req = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token && !headers.noauth ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, headers: r.headers };
};

before(async () => {
  site = mkdtempSync(join(tmpdir(), 'saintra-site-'));
  writeFileSync(join(site, 'index.html'), '<h1>site</h1>');
  const db = openDb(':memory:'); migrate(db);
  bootstrap(db, { adminUser: 'admin', adminPass: PASS, seed });
  const app = createApp({ db, config: { jwtSecret: 'x'.repeat(40), corsOrigins: ['https://saintra.test'], staticDir: site, orderMax: 3 } });
  server = createServer(app); await new Promise(r => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port;
});
after(() => { server.close(); rmSync(site, { recursive: true, force: true }); });

test('الصحة والبيانات الأصلية', async () => {
  assert.equal((await req('GET', '/api/health')).data.ok, true);
  const p = await req('GET', '/api/projects'); assert.equal(p.data.items.length, 11); assert.ok(p.data.items[0].name_en);
  assert.deepEqual((await req('GET', '/api/products')).data, p.data);
  assert.equal((await req('GET', '/api/services')).data.items.length, 6);
});

test('الدخول', async () => {
  assert.equal((await req('POST', '/api/auth/login', { username: 'admin', password: 'wrong-pass' })).status, 401);
  assert.equal((await req('GET', '/api/admin/orders')).status, 401);
  const r = await req('POST', '/api/auth/login', { username: 'admin', password: PASS }); assert.equal(r.status, 200); token = r.data.token;
  assert.equal((await req('GET', '/api/auth/me')).data.user.username, 'admin');
  assert.equal((await req('GET', '/api/admin/orders', undefined, { Authorization: 'Bearer abc.def.ghi' })).status, 401);
});

test('المشاريع: إضافة وتعديل وحذف مع توافق المسارات القديمة', async () => {
  const c = await req('POST', '/api/admin/projects', { name: 'مشروع تجريبي', name_en: 'Test project', status: 'soon', cat: 'trade', desc: 'وصف' });
  assert.equal(c.status, 200); const id = c.data.item.id;
  assert.equal((await req('POST', '/api/admin/products', { name: '' })).status, 422);
  assert.equal((await req('POST', '/api/admin/products', { name: 'x', status: 'nope' })).status, 422);
  const u = await req('PUT', '/api/admin/products/' + id, { name: 'مشروع معدّل', name_en: 'Edited', status: 'live', cat: 'trade' }); assert.equal(u.data.item.status, 'live');
  assert.equal((await req('GET', '/api/admin/projects')).data.items.find(x => x.id === id).name, 'مشروع معدّل');
  assert.equal((await req('DELETE', '/api/admin/projects/' + id)).status, 200);
  assert.equal((await req('DELETE', '/api/admin/products/' + id)).status, 404);
});

test('الطلبات من سلة الموقع', async () => {
  const good = { name: 'أحمد', phone: '+963 944 000 000', notes: 'ملاحظة', items: [{ name: 'رزقة', kind: 'تجارة إلكترونية', qty: 2 }] };
  assert.equal((await req('POST', '/api/orders', { ...good, phone: 'abc' }, { noauth: 1 })).status, 422);
  assert.equal((await req('POST', '/api/orders', { ...good, items: [] }, { noauth: 1 })).status, 422);
  const ok = await req('POST', '/api/orders', good, { noauth: 1 }); assert.equal(ok.status, 201); assert.ok(ok.data.order.number);
  const list = await req('GET', '/api/admin/orders'); assert.equal(list.data.items[0].customer, 'أحمد'); assert.equal(list.data.items[0].items[0].qty, 2); assert.equal(list.data.items[0].status, 'new');
  const p = await req('PATCH', '/api/admin/orders/' + list.data.items[0].id, { status: 'progress' }); assert.equal(p.data.item.status, 'progress');
  assert.equal((await req('PATCH', '/api/admin/orders/' + list.data.items[0].id, { status: 'bad' })).status, 422);
  assert.equal((await req('GET', '/api/admin/orders?status=progress')).data.items.length, 1);
  // الحد: 3 طلبات لكل زائر في الاختبار، والطلب الرابع مرفوض
  await req('POST', '/api/orders', { ...good, website: 'bot' }, { noauth: 1 });
  const r4 = await req('POST', '/api/orders', good, { noauth: 1 }); assert.equal(r4.status, 429);
});

test('المحتوى: الحفظ من اللوحة ويظهر في content.js', async () => {
  const put = await req('PUT', '/api/admin/content', { texts: { 'نبني المستقبل الرقمي لسوريا': { ar: 'نبني مستقبلًا رقميًا', en: 'We build a digital future' } }, nums: { 'home:0': '12' }, settings: { phone: '+963 900 000 000', facebook: 'https://facebook.com/saintra' } });
  assert.equal(put.status, 200);
  assert.equal((await req('PUT', '/api/admin/content', { settings: { facebook: 'javascript:alert(1)' } })).status, 422);
  const c = await req('GET', '/api/content'); assert.equal(c.data.ar['نبني المستقبل الرقمي لسوريا'], 'نبني مستقبلًا رقميًا'); assert.equal(c.data.i18n['نبني مستقبلًا رقميًا'], 'We build a digital future'); assert.equal(c.data.nums['home:0'], '12'); assert.equal(c.data.projects.length, 11); assert.deepEqual(c.data.products, c.data.projects); assert.ok(c.data.settings.apiUrl.startsWith('http://'));
  const js = await req('GET', '/content.js'); assert.match(js.data, /^\/\*.*\*\/\nwindow\.SAINTRA_CONTENT = /); assert.match(js.headers.get('content-type'), /javascript/);
});

test('CORS والملفات الثابتة', async () => {
  const a = await fetch(base + '/api/products', { headers: { Origin: 'https://saintra.test' } }); assert.equal(a.headers.get('access-control-allow-origin'), 'https://saintra.test');
  const b = await fetch(base + '/api/products', { headers: { Origin: 'https://evil.test' } }); assert.equal(b.headers.get('access-control-allow-origin'), null);
  assert.equal(await (await fetch(base + '/')).text(), '<h1>site</h1>');
  assert.equal((await fetch(base + '/%2e%2e/%2e%2e/etc/passwd')).status, 404);
  assert.equal((await req('PUT', '/api/admin/content', 'x', { 'Content-Type': 'text/plain' })).status, 415);
});

test('تغيير كلمة المرور', async () => {
  assert.equal((await req('POST', '/api/auth/password', { current: 'nope', next: 'another-strong-pass' })).status, 401);
  assert.equal((await req('POST', '/api/auth/password', { current: PASS, next: 'short' })).status, 422);
  assert.equal((await req('POST', '/api/auth/password', { current: PASS, next: 'another-strong-pass' })).status, 200);
});
