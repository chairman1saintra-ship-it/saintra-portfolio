import { FUNCTIONAL_MESSAGE_KEYS } from '../src/functional-messages.js';
// اختبارات الواجهة: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, migrate } from '../src/db.js';
import { createApp, bootstrap } from '../src/app.js';

const seed = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'seed', 'default-data.json'), 'utf8'));
let server, base, token, site, db;
const PASS = 'test-password-' + Math.random().toString(36).slice(2);
const req = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token && !headers.noauth ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, headers: r.headers };
};

before(async () => {
  site = mkdtempSync(join(tmpdir(), 'saintra-site-'));
  writeFileSync(join(site, 'index.html'), '<h1>site</h1>');
  writeFileSync(join(site, 'routing.js'), '/* routing asset */');
  mkdirSync(join(site, 'dashboard')); writeFileSync(join(site, 'dashboard', 'index.html'), '<h1>dashboard</h1>');
  db = openDb(':memory:'); migrate(db);
  bootstrap(db, { adminUser: 'admin', adminPass: PASS, seed });
  const app = createApp({ db, config: { jwtSecret: 'x'.repeat(40), corsOrigins: ['https://saintra.test'], staticDir: site, uploadDir: join(site, 'uploads'), orderMax: 3, restoreBackupDir: join(site, 'backups') } });
  server = createServer(app); await new Promise(r => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port;
});
after(() => { server.close(); rmSync(site, { recursive: true, force: true }); });

test('الصحة والبيانات الأصلية', async () => {
  assert.equal((await req('GET', '/api/health')).data.ok, true);
  const p = await req('GET', '/api/projects'); assert.equal(p.data.items.length, 11); assert.ok(p.data.items[0].name_en);
  assert.deepEqual((await req('GET', '/api/products')).data, p.data);
  assert.equal((await req('GET', '/api/services')).data.items.length, 6);
});

test('empty database lists do not regenerate seed records on restart', () => {
  const isolated = openDb(':memory:'); migrate(isolated); bootstrap(isolated, { seed });
  isolated.run('DELETE FROM projects'); isolated.run('DELETE FROM services');
  bootstrap(isolated, { seed });
  assert.equal(isolated.get('SELECT COUNT(*) AS n FROM projects').n, 0);
  assert.equal(isolated.get('SELECT COUNT(*) AS n FROM services').n, 0); isolated.close();
});

test('public content exposes project creation time without changing it on edit', async () => {
  const id = 'footer-created-at-fixture', created = '2024-01-02T03:04:05.000Z';
  try {
    db.run("INSERT INTO projects (id,name,name_en,kind,kind_en,description,description_en,status,cat,price,sort,created_at,updated_at,details) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", id, 'مشروع تجريبي', 'Footer fixture', '', '', '', '', 'dev', 'biz', '', 99, created, '2026-01-01T00:00:00Z', '{}');
    let response = await req('GET', '/api/content');
    assert.equal(response.data.projects.find(p => p.id === id).created_at, created);
    assert.equal(response.data.products.find(p => p.id === id).created_at, created);
    const script = await req('GET', '/content.js'), preview = { window: {} };
    vm.runInNewContext(script.data, preview);
    assert.equal(preview.window.SAINTRA_CONTENT.projects.find(p => p.id === id).created_at, created);
    db.run('UPDATE projects SET name_en = ?, updated_at = ? WHERE id = ?', 'Edited footer fixture', '2030-01-01T00:00:00Z', id);
    response = await req('GET', '/api/content');
    const project = response.data.projects.find(p => p.id === id);
    assert.equal(project.created_at, created); assert.equal(project.slug, 'edited-footer-fixture');
    const list = await req('GET', '/api/projects');
    assert.equal(Object.hasOwn(list.data.items.find(p => p.id === id), 'created_at'), false);
  } finally { db.run('DELETE FROM projects WHERE id = ?', id); }
});

test('public SQLite search normalizes both languages, categories and paginates all results', async () => {
  const projectId = 'search-test-project', prefix = 'search-test-service-';
  try {
    db.run("INSERT INTO projects (id,name,name_en,kind,kind_en,description,description_en,status,cat,price,sort,created_at,updated_at,details) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", projectId, 'إِختبار فريد', 'Unique Search Project', 'تطبيق', 'Mobile App', 'وصف فريد', 'Search project description', 'dev', 'biz', '', 99, '2026-01-01', '2026-01-01', JSON.stringify({ long: 'تفاصيل موسعة', long_en: 'Extensive unique description' }));
    for (let i = 0; i < 24; i++) db.run("INSERT INTO services (id,orig,name,name_en,description,description_en,price,sort,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)", prefix + i, '', 'خدمة اختبار ' + i, 'Searchable Service ' + i, 'وصف خدمة', 'Searchable service description', '', i, '2026-01-01', '2026-01-01');
    const find = async q => (await req('GET', '/api/search?q=' + encodeURIComponent(q) + '&limit=50')).data.items;
    assert.ok((await find('اختبار فريد')).some(x => x.id === projectId));
    assert.ok((await find('UNIQUE SEARCH')).some(x => x.id === projectId));
    assert.ok((await find('mobile app')).some(x => x.id === projectId));
    assert.ok((await find('Extensive unique')).some(x => x.id === projectId));
    assert.ok((await find('Business & institutions')).some(x => x.id === projectId));
    assert.equal((await find('Searchable Service')).filter(x => x.id.startsWith(prefix)).length, 24);
    const project = (await find('unique search project')).find(x => x.id === projectId);
    assert.equal(project.slug, (await req('GET', '/api/content')).data.projects.find(x => x.id === projectId).slug);
    const ids = []; let offset = 0, more;
    do { const result = await req('GET', '/api/search?q=Searchable&limit=7&offset=' + offset); assert.equal(result.status, 200); ids.push(...result.data.items.map(x => x.id)); offset += result.data.items.length; more = result.data.hasMore; } while (more);
    assert.equal(ids.filter(id => id.startsWith(prefix)).length, 24); assert.equal(new Set(ids).size, ids.length);
    db.run('UPDATE services SET name_en = ? WHERE id = ?', 'Freshly Updated', prefix + '0');
    assert.ok((await find('freshly updated')).some(x => x.id === prefix + '0'));
    assert.equal((await req('GET', '/api/search?q=%20')).data.items.length, 0);
    assert.equal((await req('GET', '/api/search?q=x&limit=51')).status, 422);
  } finally { db.run('DELETE FROM projects WHERE id = ?', projectId); db.run('DELETE FROM services WHERE id LIKE ?', prefix + '%'); }
});

test('الدخول', async () => {
  assert.equal((await req('POST', '/api/auth/login', { username: 'admin', password: 'wrong-pass' })).status, 401);
  assert.equal((await req('GET', '/api/admin/applications')).status, 404);
  const r = await req('POST', '/api/auth/login', { username: 'admin', password: PASS }); assert.equal(r.status, 200); token = r.data.token;
  assert.equal((await req('GET', '/api/auth/me')).data.user.username, 'admin');
  assert.equal((await req('GET', '/api/admin/applications', undefined, { Authorization: 'Bearer abc.def.ghi' })).status, 404);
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

test('dashboard project and service CRUD is reflected by public search', async () => {
  const created = [];
  try {
    for (const [collection, type] of [['projects', 'project'], ['services', 'service']]) {
      const oldName = 'SearchCreated' + type, newName = 'SearchEdited' + type;
      const initial = { name: 'اختبار ' + type, name_en: oldName, desc: 'وصف تجريبي', desc_en: 'test description', ...(type === 'project' ? { status: 'dev', cat: 'trade' } : {}) };
      const add = await req('POST', '/api/admin/' + collection, initial); assert.equal(add.status, 200); const item = add.data.item; created.push([collection, item.id]);
      const find = async value => (await req('GET', '/api/search?q=' + encodeURIComponent(value))).data.items;
      assert.ok((await find(oldName)).some(result => result.id === item.id && result.type === type));
      const edit = await req('PUT', '/api/admin/' + collection + '/' + item.id, { ...item, name_en: newName }, { 'If-Match': item.updated_at }); assert.equal(edit.status, 200);
      assert.ok(!(await find(oldName)).some(result => result.id === item.id)); assert.ok((await find(newName)).some(result => result.id === item.id));
      const del = await req('DELETE', '/api/admin/' + collection + '/' + item.id, undefined, { 'If-Match': edit.data.item.updated_at }); assert.equal(del.status, 200);
      assert.ok(!(await find(newName)).some(result => result.id === item.id));
    }
  } finally { for (const [collection, id] of created) await req('DELETE', '/api/admin/' + collection + '/' + id); }
});

test('retired order endpoints are unavailable', async () => {
  for (const [method, path] of [['POST', '/api/orders'], ['GET', '/api/admin/orders'], ['POST', '/api/admin/orders'], ['GET', '/api/admin/orders/1'], ['PATCH', '/api/admin/orders/1'], ['DELETE', '/api/admin/orders/1']]) assert.equal((await req(method, path, method === 'POST' || method === 'PATCH' ? {} : undefined)).status, 404);
});

test('المحتوى: الحفظ من اللوحة ويظهر في content.js', async () => {
  const put = await req('PUT', '/api/admin/content', { texts: { 'نبني المستقبل الرقمي لسوريا': { ar: 'نبني مستقبلًا رقميًا', en: 'We build a digital future' } }, nums: { 'home:0': '12' }, settings: { phone: '+963 900 000 000', facebook: 'https://facebook.com/saintra' } });
  assert.equal(put.status, 200);
  assert.equal((await req('PUT', '/api/admin/content', { settings: { facebook: 'javascript:alert(1)' } })).status, 422);
  const c = await req('GET', '/api/content'); assert.equal(c.data.ar['نبني المستقبل الرقمي لسوريا'], 'نبني مستقبلًا رقميًا'); assert.equal(c.data.i18n['نبني مستقبلًا رقميًا'], 'We build a digital future'); assert.equal(c.data.nums['home:0'], '12'); assert.equal(c.data.projects.length, 11); assert.deepEqual(c.data.products, c.data.projects); assert.ok(c.data.settings.apiUrl.startsWith('http://'));
  const js = await req('GET', '/content.js'); assert.match(js.data, /^\/\*.*\*\/\nwindow\.SAINTRA_CONTENT = /); assert.match(js.headers.get('content-type'), /javascript/);
  const context = { window: {} }; vm.runInNewContext(js.data, context); assert.equal(context.window.SAINTRA_CONTENT.ar['نبني المستقبل الرقمي لسوريا'], 'نبني مستقبلًا رقميًا'); assert.equal(context.window.SAINTRA_CONTENT.i18n['نبني مستقبلًا رقميًا'], 'We build a digital future');
});

test('contact CTA saves in SQLite and is delivered independently in public content', async () => {
  const before = (await req('GET', '/api/admin/content')).data;
  const key = 'home:contact-cta:button';
  const texts = { ...before.content.texts, [key]: { ar: 'ابدأ مشروعك', en: 'Custom contact button' } };
  assert.equal((await req('PUT', '/api/admin/content', { texts }, { 'If-Match': before.revision })).status, 200);
  assert.equal(JSON.parse(db.get("SELECT value FROM content WHERE key = 'site'").value).texts[key].en, 'Custom contact button');
  const publicContent = (await req('GET', '/api/content')).data;
  assert.equal(publicContent.ar[key], 'ابدأ مشروعك'); assert.equal(publicContent.i18n[key], 'Custom contact button');
  assert.notEqual(publicContent.i18n['ابدأ مشروعك'], 'Custom contact button');
  const exported = (await req('GET', '/content.js')).data; const ctx = { window: {} }; vm.runInNewContext(exported, ctx);
  assert.equal(ctx.window.SAINTRA_CONTENT.i18n[key], 'Custom contact button');
  assert.equal((await req('PUT', '/api/admin/content', { texts: before.content.texts })).status, 200);
});

test('content updates preserve old functional keys and cannot create or change them', async () => {
  const row = db.get("SELECT value, updated_at FROM content WHERE key = 'site'");
  const original = JSON.parse(row.value), old = structuredClone(original), keys = [...FUNCTIONAL_MESSAGE_KEYS];
  old.texts ||= {}; for (let i = 0; i < keys.length; i += 2) old.texts[keys[i]] = { ar: 'قيمة قديمة', en: 'Existing value' };
  db.run("UPDATE content SET value = ? WHERE key = 'site'", JSON.stringify(old));
  try {
    const incoming = Object.fromEntries(keys.map(k => [k, { ar: 'تغيير', en: 'Changed' }]));
    incoming['عنوان تجريبي قابل للتحرير'] = { ar: 'عنوان جديد', en: 'Editable title' };
    const result = await req('PUT', '/api/admin/content', { texts: incoming }); assert.equal(result.status, 200);
    const saved = JSON.parse(db.get("SELECT value FROM content WHERE key = 'site'").value).texts;
    for (let i = 0; i < keys.length; i++) assert.deepEqual(saved[keys[i]], i % 2 === 0 ? old.texts[keys[i]] : undefined, keys[i]);
    assert.equal(saved['عنوان تجريبي قابل للتحرير'].en, 'Editable title');
    const publicContent = (await req('GET', '/api/content')).data;
    for (const key of ['يرجى كتابة الاسم', 'تم الحفظ بنجاح']) { assert.equal(publicContent.ar[key], undefined); assert.equal(publicContent.i18n[key], undefined); }
    assert.equal(publicContent.ar['عنوان تجريبي قابل للتحرير'], 'عنوان جديد');
    const omitted = await req('PUT', '/api/admin/content', { texts: {} }); assert.equal(omitted.status, 200);
    assert.deepEqual(omitted.data.content.texts[keys[0]], old.texts[keys[0]]);
  } finally { db.run("UPDATE content SET value = ?, updated_at = ? WHERE key = 'site'", row.value, row.updated_at); }
});

test('conditional content and record updates reject stale revisions without data loss', async () => {
  const first = (await req('GET', '/api/admin/content')).data;
  const changed = await req('PUT', '/api/admin/content', { texts: { hero: { ar: 'الجديد', en: 'New' } } }, { 'If-Match': first.revision });
  assert.equal(changed.status, 200); assert.notEqual(changed.data.revision, first.revision);
  const stale = await req('PUT', '/api/admin/content', { texts: { hero: { ar: 'قديم', en: 'Old' } } }, { 'If-Match': first.revision });
  assert.equal(stale.status, 409); assert.equal((await req('GET', '/api/admin/content')).data.content.texts.hero.en, 'New');
  assert.equal((await req('PUT', '/api/admin/content', { texts: first.content.texts })).status, 200); // legacy clients remain supported
  const project = (await req('GET', '/api/admin/projects')).data.items[0];
  const updated = await req('PUT', '/api/admin/projects/' + project.id, { ...project, name: project.name + ' test' }, { 'If-Match': project.updated_at });
  assert.equal(updated.status, 200); assert.equal((await req('DELETE', '/api/admin/projects/' + project.id, undefined, { 'If-Match': project.updated_at })).status, 409);
  assert.equal((await req('PUT', '/api/admin/projects/' + project.id, project, { 'If-Match': updated.data.item.updated_at })).status, 200);
});

test('legacy FAQs can be assigned and edited without changing unrelated records', async () => {
  if (!token) { const login = await req('POST', '/api/auth/login', { username: 'admin', password: PASS }); assert.equal(login.status, 200); token = login.data.token; }
  const raw = db.get("SELECT value, updated_at FROM content WHERE key = 'site'");
  try {
    const before = (await req('GET', '/api/admin/content')).data;
    const record = before.content.faq.find(f => f.id === 'f9'); assert.ok(record);
    const dashboard = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dashboard', 'index.html'), 'utf8');
    const start = dashboard.indexOf('const faqPage ='), end = dashboard.indexOf('const COLS =', start);
    const context = { DICT: {} }; vm.createContext(context);
    vm.runInContext(dashboard.slice(start, end) + '\nthis.preview = faqForEditor;', context);
    const edited = { ...context.preview(record), q: 'سؤال معدل', q_en: 'Edited question', a: 'إجابة معدلة', a_en: 'Edited answer' };
    assert.equal(edited.page, 'services'); assert.equal(record.page, 'faq'); assert.equal(edited.group, record.group);
    const faq = before.content.faq.map(f => f.id === record.id ? edited : f);
    const saved = await req('PUT', '/api/admin/content', { faq }, { 'If-Match': before.revision }); assert.equal(saved.status, 200);
    assert.deepEqual(saved.data.content.faq.filter(f => f.id !== record.id), before.content.faq.filter(f => f.id !== record.id));
    const publicContent = (await req('GET', '/api/content')).data;
    assert.ok(publicContent.faq.some(f => f.page === 'services' && f.q === edited.q && f.a === edited.a));
    assert.equal(publicContent.i18n[edited.q], edited.q_en); assert.equal(publicContent.i18n[edited.a], edited.a_en);
  } finally { db.run("UPDATE content SET value = ?, updated_at = ? WHERE key = 'site'", raw.value, raw.updated_at); }
});

test('retired application APIs and permission are unavailable', async () => {
  for (const [method, path] of [['GET', '/api/admin/applications'], ['POST', '/api/admin/applications'], ['PUT', '/api/admin/applications/old'], ['DELETE', '/api/admin/applications/old']]) {
    assert.equal((await req(method, path, method === 'POST' || method === 'PUT' ? {} : undefined)).status, 404);
  }
  assert.ok(!(await req('GET', '/api/auth/me')).data.user.perms.includes('applications'));
});

test('super-admin restore verifies a backup, detects stale data and rolls back on failure', async () => {
  async function snapshot() {
    const c = (await req('GET', '/api/admin/content')).data, lists = {};
    for (const k of ['projects', 'services']) lists[k] = (await req('GET', '/api/admin/' + k)).data.items;
    const expected = { content: c.revision }; for (const [k, list] of Object.entries(lists)) expected[k] = list.map(x => [String(x.id), x.updated_at]).sort((a, b) => a[0].localeCompare(b[0]));
    return { expected, backup: { version: 2, texts: {}, nums: {}, departments: [], faq: [], settings: {}, ...c.content, ...lists } };
  }
  const savedContent = db.get("SELECT value FROM content WHERE key = 'site'"), legacy = JSON.parse(savedContent.value);
  legacy.texts ||= {}; legacy.texts['يرجى كتابة الاسم'] = { ar: 'قيمة قديمة', en: 'Legacy message' };
  db.run("UPDATE content SET value = ? WHERE key = 'site'", JSON.stringify(legacy));
  const before = await snapshot(), originalName = before.backup.projects[0].name;
  const invalid = await req('POST', '/api/admin/restore', { ...before, confirm: 'NO' }); assert.equal(invalid.status, 422);
  assert.equal((await req('POST', '/api/admin/restore', { ...before, confirm: 'REPLACE_SUPPORTED_RECORDS' }, { noauth: 1 })).status, 401);
  const changedBackup = structuredClone(before.backup); changedBackup.projects[0].name = 'Restored project'; changedBackup.orders = [{ id: 'legacy-demo-order', arbitrary: 'ignored' }]; changedBackup.applications = [{ id: 'legacy-application', name: 'Preserved in original backup' }];
  changedBackup.texts['يرجى كتابة الاسم'] = { ar: 'استبدال', en: 'Replaced' };
  changedBackup.texts['تم الحفظ بنجاح'] = { ar: 'رسالة جديدة', en: 'New message' };
  const good = await req('POST', '/api/admin/restore', { expected: before.expected, backup: changedBackup, confirm: 'REPLACE_SUPPORTED_RECORDS' }); assert.equal(good.status, 200); assert.equal(Object.hasOwn(good.data.counts, 'applications'), false);
  assert.equal(changedBackup.applications[0].id, 'legacy-application');
  const restoredTexts = (await req('GET', '/api/admin/content')).data.content.texts;
  assert.deepEqual(restoredTexts['يرجى كتابة الاسم'], legacy.texts['يرجى كتابة الاسم']); assert.equal(restoredTexts['تم الحفظ بنجاح'], undefined);
  assert.equal((await req('GET', '/api/admin/projects')).data.items[0].name, 'Restored project');
  const files = readdirSync(join(site, 'backups')); assert.equal(files.length, 1);
  const copy = new DatabaseSync(join(site, 'backups', files[0]), { readOnly: true });
  assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(copy.prepare('SELECT name FROM projects WHERE id = ?').get(before.backup.projects[0].id).name, originalName); copy.close();
  assert.equal((await req('POST', '/api/admin/restore', { ...before, confirm: 'REPLACE_SUPPORTED_RECORDS' })).status, 409);
  const current = await snapshot(); current.backup.projects[0].name = 'Must roll back';
  db.raw.exec("CREATE TRIGGER test_restore_failure BEFORE INSERT ON services BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  assert.equal((await req('POST', '/api/admin/restore', { ...current, confirm: 'REPLACE_SUPPORTED_RECORDS' })).status, 500);
  db.raw.exec('DROP TRIGGER test_restore_failure');
  assert.equal((await req('GET', '/api/admin/projects')).data.items[0].name, 'Restored project');
  assert.equal((await req('GET', '/api/auth/me')).data.user.username, 'admin');
});

test('CORS والملفات الثابتة', async () => {
  const a = await fetch(base + '/api/products', { headers: { Origin: 'https://saintra.test' } }); assert.equal(a.headers.get('access-control-allow-origin'), 'https://saintra.test');
  const b = await fetch(base + '/api/products', { headers: { Origin: 'https://evil.test' } }); assert.equal(b.headers.get('access-control-allow-origin'), null);
  assert.equal(await (await fetch(base + '/')).text(), '<h1>site</h1>');
  assert.equal((await fetch(base + '/%2e%2e/%2e%2e/etc/passwd')).status, 404);
  assert.equal((await req('PUT', '/api/admin/content', 'x', { 'Content-Type': 'text/plain' })).status, 415);
});

test('direct public page requests serve the site without changing other routes', async () => {
  for (const path of ['/projects', '/projects/lavie', '/projects/lavie/', '/services', '/enterprise', '/roadmap', '/about', '/careers', '/tech', '/faq', '/privacy', '/terms', '/contact']) {
    const r = await fetch(base + path); assert.equal(r.status, 200, path); assert.equal(await r.text(), '<h1>site</h1>', path);
    assert.match(r.headers.get('content-type'), /text\/html/, path);
  }
  const head = await fetch(base + '/projects/lavie', { method: 'HEAD' }); assert.equal(head.status, 200); assert.equal(await head.text(), '');
  assert.equal((await fetch(base + '/projects/name.with.dots', { headers: { Accept: 'text/html' } })).status, 200);
  assert.equal((await fetch(base + '/projects/missing.png', { headers: { Accept: 'image/png' } })).status, 404);
  assert.equal(await (await fetch(base + '/routing.js')).text(), '/* routing asset */');
  assert.equal(await (await fetch(base + '/routing.js?v=contact-1')).text(), '/* routing asset */');
  assert.equal(await (await fetch(base + '/dashboard/')).text(), '<h1>dashboard</h1>');
  for (const path of ['/dashboard/overview', '/dashboard/messages', '/dashboard/projects', '/dashboard/roadmap', '/dashboard/services', '/dashboard/departments', '/dashboard/faq', '/dashboard/users', '/dashboard/settings', ...['home', 'navbar', 'footer', 'contact', 'services', 'enterprise', 'projects', 'roadmap', 'about', 'tech', 'faq', 'privacy', 'terms', 'general'].map(id => '/dashboard/pages/' + id)]) {
    const r = await fetch(base + path); assert.equal(r.status, 200, path); assert.equal(await r.text(), '<h1>dashboard</h1>', path);
  }
  assert.equal((await fetch(base + '/dashboard/pages/home', { method: 'HEAD' })).status, 200);
  for (const path of ['/dashboard/applications', '/dashboard/pages/careers', '/dashboard/missing', '/dashboard/missing.js', '/dashboard/pages/unknown']) assert.equal((await fetch(base + path)).status, 404, path);
  for (const path of ['/missing', '/missing.js', '/projects/missing.png', '/api/unknown']) assert.equal((await fetch(base + path)).status, 404, path);
  assert.equal((await fetch(base + '/services', { method: 'POST' })).status, 404);
});

test('تغيير كلمة المرور', async () => {
  assert.equal((await req('POST', '/api/auth/password', { current: 'nope', next: 'another-strong-pass' })).status, 401);
  assert.equal((await req('POST', '/api/auth/password', { current: PASS, next: 'short' })).status, 422);
  assert.equal((await req('POST', '/api/auth/password', { current: PASS, next: 'another-strong-pass' })).status, 200);
});
