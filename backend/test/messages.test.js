// اختبارات الرسائل والمرفقات والردود بالبريد والمشرفين وشعارات المنتجات
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import net from 'node:net';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, migrate } from '../src/db.js';
import { createApp, bootstrap } from '../src/app.js';

const seed = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'seed', 'default-data.json'), 'utf8'));
const PASS = 'super-pass-' + Math.random().toString(36).slice(2);
let server, base, smtpSrv, mails = [], tmp, superTok, smtpCfg, db, smtpFinal = '250 queued', smtpDelay = 0;
const PDF = Buffer.from('%PDF-1.4\n% test pdf\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a5d80000000049454e44ae426082', 'hex');

function fakeSmtp() { // خادم SMTP وهمي يحفظ الرسائل التي تصله
  return net.createServer(s => {
    let data = false, cur = '', auth = 0;
    s.write('220 fake ESMTP\r\n');
    s.on('data', d => { const str = d.toString();
      if (data) { cur += str; if (cur.endsWith('\r\n.\r\n')) { data = false; mails.push(cur); cur = ''; const answer = smtpFinal; if (answer === 'DROP') s.destroy(); else if (smtpDelay) setTimeout(() => s.write(answer + '\r\n'), smtpDelay); else s.write(answer + '\r\n'); } return; }
      for (const line of str.split('\r\n').filter(Boolean)) {
        if (/^EHLO/i.test(line)) s.write('250-fake\r\n250 AUTH LOGIN\r\n');
        else if (/^AUTH LOGIN/i.test(line)) { auth = 1; s.write('334 VXNlcm5hbWU6\r\n'); }
        else if (/^DATA/i.test(line)) { data = true; s.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) { s.write('221 bye\r\n'); s.end(); }
        else if (/^(MAIL|RCPT)/i.test(line)) s.write('250 ok\r\n');
        else if (auth === 1) { auth = 2; s.write('334 UGFzc3dvcmQ6\r\n'); } else if (auth === 2) { auth = 0; s.write('235 ok\r\n'); } else s.write('500 ?\r\n');
      } });
  });
}
const call = async (method, path, { token, json, form, raw } = {}) => {
  const headers = {}; let body;
  if (token) headers.Authorization = 'Bearer ' + token;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  if (form) body = form;
  const r = await fetch(base + path, { method, headers, body });
  if (raw) return r;
  const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
  return { status: r.status, data };
};
const fd = (fields, file) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.append(k, v); if (file) f.append('file', new Blob([file.data], { type: file.type }), file.name); return f; };

before(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'saintra-msg-'));
  smtpSrv = fakeSmtp(); await new Promise(r => smtpSrv.listen(0, r));
  db = openDb(':memory:'); migrate(db);
  bootstrap(db, { adminUser: 'fadel', adminPass: PASS, seed });
  smtpCfg = { host: '127.0.0.1', port: smtpSrv.address().port, secure: 'none', user: 'u', pass: 'p', from: 'info@saintra.test', fromName: 'ساينترا' };
  const app = createApp({ db, config: { jwtSecret: 'y'.repeat(40), uploadDir: join(tmp, 'up'), messageMax: 50, smtp: smtpCfg } });
  server = createServer(app); await new Promise(r => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port;
  superTok = (await call('POST', '/api/auth/login', { json: { username: 'fadel', password: PASS } })).data.token;
});
after(() => { server.close(); smtpSrv.close(); rmSync(tmp, { recursive: true, force: true }); });

test('النموذج: يصل بالملف إلى المحادثة', async () => {
  assert.equal((await call('POST', '/api/messages', { form: fd({ name: 'سامر', email: 'bad', message: 'أريد تطبيقًا لمطعمي' }) })).status, 422);
  assert.equal((await call('POST', '/api/messages', { form: fd({ name: 'سامر', email: 'samer@example.com', message: 'أريد تطبيقًا' }, { data: Buffer.from('MZ fake exe'), type: 'application/pdf', name: 'x.exe' }) })).status, 422);
  assert.equal((await call('POST', '/api/messages', { form: fd({ name: 'سامر', email: 'samer@example.com', message: 'أريد تطبيقًا' }, { data: Buffer.from('not a pdf'), type: 'application/pdf', name: 'fake.pdf' }) })).status, 422);
  const ok = await call('POST', '/api/messages', { form: fd({ name: 'سامر', email: 'Samer@Example.com', phone: '+963 944 111 222', service: 'تطبيقات الجوال', message: 'أريد تطبيقًا لمطعمي مع قائمة طعام' }, { data: PDF, type: 'application/pdf', name: 'متطلبات المشروع.pdf' }) });
  assert.equal(ok.status, 201);
  const second = await call('POST', '/api/messages', { form: fd({ name: 'سامر', email: 'samer@example.com', message: 'ونسيت أن أذكر التوصيل' }) });
  assert.equal(second.status, 201);
  const list = await call('GET', '/api/admin/threads', { token: superTok });
  assert.equal(list.data.items.length, 1); assert.equal(list.data.counts.unread, 1); assert.equal(list.data.mail.ready, true);
  const peek = await call('GET', '/api/admin/threads/' + list.data.items[0].id + '?peek=1', { token: superTok }); assert.equal(peek.status, 200);
  assert.equal((await call('GET', '/api/admin/threads?filter=unread', { token: superTok })).data.items.length, 1);
  const th = await call('GET', '/api/admin/threads/' + list.data.items[0].id, { token: superTok });
  assert.equal(th.data.messages.length, 2); assert.equal(th.data.messages[0].form.email, 'samer@example.com'); assert.equal(th.data.messages[0].file.name, 'متطلبات المشروع.pdf');
  assert.equal((await call('GET', '/api/admin/threads?filter=unread', { token: superTok })).data.items.length, 0); // فُتحت فصارت مقروءة
  const f = await call('GET', '/api/admin/files/' + th.data.messages[0].file.id, { token: superTok, raw: true });
  assert.equal(f.status, 200); assert.match(f.headers.get('content-disposition'), /attachment/); assert.deepEqual(Buffer.from(await f.arrayBuffer()), PDF);
  assert.equal((await call('GET', '/api/admin/files/' + th.data.messages[0].file.id, { raw: true })).status, 401);
});

test('الرد: عادي ومقتبس ومع مرفق، ويصل بالبريد', async () => {
  const id = (await call('GET', '/api/admin/threads', { token: superTok })).data.items[0].id;
  const msgs = (await call('GET', '/api/admin/threads/' + id, { token: superTok })).data.messages;
  const r1 = await call('POST', `/api/admin/threads/${id}/messages`, { token: superTok, form: fd({ body: 'أهلًا سامر، وصلنا طلبك.' }) });
  assert.equal(r1.status, 200); assert.equal(r1.data.message.mail_status, 'sent');
  const r2 = await call('POST', `/api/admin/threads/${id}/messages`, { token: superTok, form: fd({ body: 'التوصيل ممكن ضمن المرحلة الأولى.', reply_to: msgs[1].id }, { data: PNG, type: 'image/png', name: 'تصميم.png' }) });
  assert.equal(r2.data.message.reply_to, msgs[1].id); assert.equal(r2.data.message.file.name, 'تصميم.png'); assert.equal(r2.data.message.mail_status, 'sent');
  assert.equal(mails.length, 2);
  assert.match(mails[1], /To: <?samer@example.com>?/); assert.match(mails[1], /From: =\?UTF-8\?B\?.+\?= <info@saintra.test>/); assert.match(mails[1], /Content-Disposition: attachment/);
  assert.equal((await call('POST', `/api/admin/threads/${id}/messages`, { token: superTok, form: fd({ body: '' }) })).status, 422);
  const star = await call('PATCH', '/api/admin/threads/' + id, { token: superTok, json: { starred: true } }); assert.equal(star.data.thread.starred, true);
  assert.equal((await call('GET', '/api/admin/threads?filter=starred', { token: superTok })).data.items.length, 1);
});

test('project details accept non-whitespace text and retain the maximum', async () => {
  const fields = { name: 'سامر', email: 'samer@example.com' };
  assert.equal((await call('POST', '/api/messages', { form: fd({ ...fields, message: 'x' }) })).status, 201);
  assert.equal((await call('POST', '/api/messages', { form: fd({ ...fields, message: '  \n  ' }) })).status, 422);
  assert.equal((await call('POST', '/api/messages', { form: fd({ ...fields, message: 'a'.repeat(4000) }) })).status, 201);
  assert.equal((await call('POST', '/api/messages', { form: fd({ ...fields, message: 'a'.repeat(4001) }) })).status, 422);
});

test('failed or unconfigured SMTP preserves replies without claiming delivery', async () => {
  const id = (await call('GET', '/api/admin/threads', { token: superTok })).data.items[0].id;
  const url = '/api/admin/threads/' + id + '/messages';
  try {
    smtpFinal = '550 internal-sensitive-details';
    const rejected = await call('POST', url, { token: superTok, form: fd({ body: 'Test failure' }, { data: PNG, type: 'image/png', name: 'test.png' }) });
    assert.equal(rejected.data.message.mail_status, 'failed'); assert.equal(rejected.data.message.file.name, 'test.png');
    smtpFinal = '250 queued'; smtpCfg.host = '';
    assert.equal((await call('GET', '/api/admin/mail', { token: superTok })).data.ready, false);
    const saved = await call('POST', url, { token: superTok, form: fd({ body: 'Saved only' }) });
    assert.equal(saved.data.message.mail_status, 'not_configured');
    const history = (await call('GET', '/api/admin/threads/' + id, { token: superTok })).data.messages;
    assert.ok(history.some(m => m.id === rejected.data.message.id && m.mail_status === 'failed'));
    assert.ok(history.some(m => m.id === saved.data.message.id && m.mail_status === 'not_configured'));
  } finally { smtpFinal = '250 queued'; smtpCfg.host = '127.0.0.1'; }
});

test('operation IDs prevent duplicate replies and validate payload identity', async () => {
  const thread = (await call('GET', '/api/admin/threads', { token: superTok })).data.items[0].id;
  const path = '/api/admin/threads/' + thread + '/messages', fields = { operation_id: 'op-replay-1', body: 'Unique reply with attachment' };
  const file = { data: PNG, type: 'image/png', name: 'test.png' }, before = mails.length;
  const first = await call('POST', path, { token: superTok, form: fd(fields, file) }); assert.equal(first.data.message.mail_status, 'sent');
  const replay = await call('POST', path, { token: superTok, form: fd(fields, file) }); assert.equal(replay.data.replayed, true); assert.equal(replay.data.message.id, first.data.message.id); assert.equal(mails.length, before + 1);
  const conflict = await call('POST', path, { token: superTok, form: fd({ ...fields, body: 'Different reply' }, file) }); assert.equal(conflict.status, 409); assert.equal(conflict.data.code, 'OPERATION_CONFLICT');
  const status = await call('GET', '/api/admin/threads/' + thread + '/operations/' + fields.operation_id, { token: superTok }); assert.equal(status.data.state, 'sent'); assert.equal(status.data.message.file.name, file.name);
});

test('uncertain attempts are never resent without explicit acknowledgement', async () => {
  const thread = (await call('GET', '/api/admin/threads', { token: superTok })).data.items[0].id, path = '/api/admin/threads/' + thread + '/messages';
  const fields = { operation_id: 'op-uncertain-1', body: 'A reply with uncertain result' }, file = { data: PNG, type: 'image/png', name: 'uncertain.png' }, before = mails.length;
  try {
    smtpFinal = 'DROP'; const first = await call('POST', path, { token: superTok, form: fd(fields, file) });
    assert.equal(first.data.message.mail_status, 'uncertain'); assert.equal(first.data.message.mail_error, 'SMTP_UNCERTAIN');
    const replay = await call('POST', path, { token: superTok, form: fd(fields, file) }); assert.equal(replay.data.message.id, first.data.message.id); assert.equal(replay.data.message.file.name, file.name); assert.equal(mails.length, before + 1);
    const blocked = await call('POST', path, { token: superTok, form: fd({ ...fields, operation_id: 'op-uncertain-2' }, file) }); assert.equal(blocked.status, 409); assert.equal(blocked.data.code, 'DUPLICATE_DELIVERY_RISK'); assert.equal(mails.length, before + 1);
    smtpFinal = '250 queued'; const acknowledged = await call('POST', path, { token: superTok, form: fd({ ...fields, operation_id: 'op-uncertain-2', acknowledge_uncertain: 'true' }, file) }); assert.equal(acknowledged.data.message.mail_status, 'sent'); assert.equal(mails.length, before + 2);
  } finally { smtpFinal = '250 queued'; }
});

test('concurrent attempts cannot dispatch the same reply twice', async () => {
  const thread = (await call('GET', '/api/admin/threads', { token: superTok })).data.items[0].id, path = '/api/admin/threads/' + thread + '/messages';
  const fields = { operation_id: 'op-concurrent-1', body: 'Concurrent operation test' }, before = mails.length;
  try {
    smtpDelay = 200; const first = call('POST', path, { token: superTok, form: fd(fields) });
    let pending; for (let i = 0; i < 50; i++) { pending = await call('GET', '/api/admin/threads/' + thread + '/operations/' + fields.operation_id, { token: superTok }); if (pending.status === 200) break; await new Promise(resolve => setTimeout(resolve, 5)); }
    assert.equal(pending.data.state, 'pending');
    const replay = await call('POST', path, { token: superTok, form: fd(fields) }); assert.equal(replay.data.message.mail_status, 'pending'); assert.equal(replay.data.replayed, true);
    const blocked = await call('POST', path, { token: superTok, form: fd({ ...fields, operation_id: 'op-concurrent-2' }) }); assert.equal(blocked.data.code, 'DELIVERY_IN_PROGRESS');
    assert.equal((await first).data.message.mail_status, 'sent'); assert.equal(mails.length, before + 1);
  } finally { smtpDelay = 0; }
});

test('expired operations become uncertain and provider errors remain sanitized', async () => {
  const thread = (await call('GET', '/api/admin/threads', { token: superTok })).data.items[0].id, path = '/api/admin/threads/' + thread + '/messages';
  const fields = { operation_id: 'op-expired-1', body: 'Expired operation test' };
  const sent = await call('POST', path, { token: superTok, form: fd(fields) });
  db.run("UPDATE smtp_attempts SET state = 'pending', lease_until = '2000-01-01T00:00:00.000Z' WHERE operation_id = ?", fields.operation_id);
  db.run("UPDATE messages SET mail_status = 'pending', mail_error = ? WHERE id = ?", 'private provider detail', sent.data.message.id);
  const result = await call('GET', '/api/admin/threads/' + thread + '/operations/' + fields.operation_id, { token: superTok }); assert.equal(result.data.state, 'uncertain'); assert.equal(result.data.message.mail_error, 'SMTP_UNCERTAIN');
  db.run("UPDATE messages SET mail_error = ? WHERE id = ?", 'private provider detail', sent.data.message.id);
  const list = await call('GET', '/api/admin/threads/' + thread, { token: superTok }); const message = list.data.messages.find(m => m.id === sent.data.message.id);
  assert.equal(message.mail_error, 'SMTP_FAILED'); assert.ok(!JSON.stringify(list.data).includes('private provider detail'));
});

test('legacy pending replies are shown as uncertain and protected from unacknowledged duplicates', async () => {
  const thread = (await call('GET', '/api/admin/threads', { token: superTok })).data.items[0].id, id = 'legacy-pending-test', body = 'Old pending reply';
  db.run("INSERT INTO messages(id, thread_id, sender, author, body, mail_status, created_at) VALUES (?, ?, 'team', 'admin', ?, 'pending', ?)", id, thread, body, new Date().toISOString());
  const messages = (await call('GET', '/api/admin/threads/' + thread, { token: superTok })).data.messages;
  assert.equal(messages.find(m => m.id === id).mail_status, 'uncertain'); assert.equal(db.get('SELECT mail_status FROM messages WHERE id = ?', id).mail_status, 'pending');
  const path = '/api/admin/threads/' + thread + '/messages'; const denied = await call('POST', path, { token: superTok, form: fd({ body, operation_id: 'legacy-retry' }) });
  assert.equal(denied.status, 409); assert.equal(denied.data.code, 'DUPLICATE_DELIVERY_RISK');
  const allowed = await call('POST', path, { token: superTok, form: fd({ body, operation_id: 'legacy-retry', acknowledge_uncertain: 'true' }) }); assert.equal(allowed.data.message.mail_status, 'sent');
});

test('configured sender can change without rewriting dashboard settings', async () => {
  const row = db.get("SELECT value FROM content WHERE key = 'site'"), doc = JSON.parse(row.value), oldFrom = smtpCfg.from;
  doc.settings ||= {}; doc.settings.mailFrom = 'dashboard@example.test'; db.run("UPDATE content SET value = ? WHERE key = 'site'", JSON.stringify(doc));
  try {
    smtpCfg.from = 'first@example.test'; assert.equal((await call('GET', '/api/admin/mail', { token: superTok })).data.from, 'first@example.test');
    smtpCfg.from = 'second@example.test'; assert.equal((await call('GET', '/api/admin/mail', { token: superTok })).data.from, 'second@example.test');
    assert.equal(JSON.parse(db.get("SELECT value FROM content WHERE key = 'site'").value).settings.mailFrom, 'dashboard@example.test');
    smtpCfg.from = ''; assert.equal((await call('GET', '/api/admin/mail', { token: superTok })).data.from, 'dashboard@example.test');
  } finally { smtpCfg.from = oldFrom; db.run("UPDATE content SET value = ? WHERE key = 'site'", row.value); }
});

test('المشرفون والصلاحيات', async () => {
  assert.equal((await call('POST', '/api/admin/users', { token: superTok, json: { username: 'ali', password: 'short', perms: [] } })).status, 422);
  const c = await call('POST', '/api/admin/users', { token: superTok, json: { username: 'ali', password: 'ali-strong-pass', display_name: 'علي', perms: ['messages'] } });
  assert.equal(c.status, 200); assert.equal(c.data.item.role, 'admin');
  const ali = (await call('POST', '/api/auth/login', { json: { username: 'ali', password: 'ali-strong-pass' } })).data;
  assert.deepEqual(ali.user.perms, ['messages']);
  const id = (await call('GET', '/api/admin/threads', { token: ali.token })).data.items[0].id;
  assert.equal((await call('POST', `/api/admin/threads/${id}/messages`, { token: ali.token, form: fd({ body: 'رد' }) })).status, 403);
  assert.equal((await call('GET', '/api/admin/threads/' + id + '/operations/op-replay-1', { token: ali.token })).status, 403);
  assert.equal((await call('GET', '/api/admin/applications', { token: ali.token })).status, 403);
  assert.equal((await call('GET', '/api/admin/applications', { token: ali.token })).status, 403);
  assert.equal((await call('POST', '/api/admin/restore', { token: ali.token, json: {} })).status, 403);
  assert.equal((await call('GET', '/api/admin/users', { token: ali.token })).status, 403);
  await call('PATCH', '/api/admin/users/' + c.data.item.id, { token: superTok, json: { perms: ['messages', 'reply'] } });
  const r = await call('POST', `/api/admin/threads/${id}/messages`, { token: ali.token, form: fd({ body: 'رد من علي' }) });
  assert.equal(r.status, 200); assert.equal(r.data.message.author, 'علي');
  await call('PATCH', '/api/admin/users/' + c.data.item.id, { token: superTok, json: { active: false } });
  assert.equal((await call('GET', '/api/admin/threads', { token: ali.token })).status, 401);
  assert.equal((await call('DELETE', '/api/admin/users/1', { token: superTok })).status, 422); // لا يحذف نفسه
  assert.equal((await call('DELETE', '/api/admin/users/' + c.data.item.id, { token: superTok })).status, 200);
});

test('شعار المشروع يصل إلى content.js', async () => {
  const p = (await call('GET', '/api/admin/projects', { token: superTok })).data.items[0];
  const logo = 'data:image/png;base64,' + PNG.toString('base64');
  assert.equal((await call('PUT', '/api/admin/products/' + p.id, { token: superTok, json: { ...p, logo: 'javascript:alert(1)' } })).status, 422);
  assert.equal((await call('PUT', '/api/admin/products/' + p.id, { token: superTok, json: { ...p, logo } })).data.item.logo, logo);
  const c = await call('GET', '/api/content'); assert.equal(c.data.projects.find(x => x.name === p.name).logo, logo); assert.deepEqual(c.data.products, c.data.projects);
});

test('صلاحية المنتجات القديمة تمنح وصول المشاريع دون منح صلاحيات أخرى', async () => {
  const created = await call('POST', '/api/admin/users', { token: superTok, json: { username: 'projectadmin', password: 'project-strong-pass', perms: ['products'] } });
  assert.equal(created.status, 200);
  const auth = (await call('POST', '/api/auth/login', { json: { username: 'projectadmin', password: 'project-strong-pass' } })).data;
  assert.ok(auth.user.perms.includes('projects')); assert.ok(auth.user.perms.includes('products'));
  const p = (await call('GET', '/api/admin/projects', { token: auth.token })).data.items[0];
  assert.equal((await call('PUT', '/api/admin/projects/' + p.id, { token: auth.token, json: p })).status, 200);
  assert.equal((await call('PUT', '/api/admin/products/' + p.id, { token: auth.token, json: p })).status, 200);
  assert.equal((await call('GET', '/api/admin/applications', { token: auth.token })).status, 403);
});
