// معالج الطلبات: واجهة REST للموقع واللوحة، وتقديم ملفات الموقع اختياريًا.
import { randomUUID, createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join, normalize, resolve, extname, sep } from 'node:path';
import { hashPassword, verifyPassword, signToken, verifyToken } from './auth.js';
import { rateLimiter } from './ratelimit.js';
import { projectInput, serviceInput, applicationInput, contentInput } from './validate.js';
import { buildContent } from './content.js';
import { preserveFunctionalMessageValues } from './functional-messages.js';
import { readMultipart } from './multipart.js';
import { checkFile, fileStore, MAX_FILE } from './files.js';
import { sendMail, smtpConfigured, EMAIL_RE, SEND_DEADLINE_MS } from './mail.js';
import { makeRestoreBackup } from './restore-backup.js';

// صلاحيات المشرفين. السوبر أدمن يملكها كلها، ويضيف المشرفين ويحدد صلاحياتهم.
export const PERMS = { messages: 'قراءة الرسائل', reply: 'الرد على الرسائل', content: 'نصوص الصفحات والقوائم', projects: 'المشاريع وشعاراتها', applications: 'طلبات التوظيف', settings: 'الإعدادات' };

const now = () => new Date().toISOString();
const nextTimestamp = previous => { const t = Date.parse(previous || ''); return new Date(Math.max(Date.now(), Number.isFinite(t) ? t + 1 : 0)).toISOString(); };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };

class HttpError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }

const parseJ = (t, d) => { try { return JSON.parse(t || '') || d; } catch { return d; } };
const searchNormalize = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[\u0640\u064b-\u065f\u0670\u06d6-\u06ed]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();
const SEARCH_CATEGORIES = [['biz', 'الأعمال والمؤسسات', 'Business & institutions'], ['trade', 'التجارة والخدمات', 'Retail & services'], ['move', 'التنقل والخرائط', 'Mobility & maps'], ['fun', 'المجتمع والترفيه', 'Community & entertainment']];
const rowProject = r => r && ({ id: r.id, logo: r.logo || '', details: parseJ(r.details, {}), name: r.name, name_en: r.name_en, kind: r.kind, kind_en: r.kind_en, desc: r.description, desc_en: r.description_en, status: r.status, cat: r.cat, price: r.price, sort: r.sort, updated_at: r.updated_at });
const rowService = r => r && ({ id: r.id, orig: r.orig, name: r.name, name_en: r.name_en, desc: r.description, desc_en: r.description_en, price: r.price, sort: r.sort, updated_at: r.updated_at });
const permissionAliases = perms => { const p = new Set(perms); if (p.has('products') || p.has('projects')) { p.add('projects'); p.add('products'); } return [...p]; };
const rowUser = r => r && ({ id: r.id, username: r.username, display_name: r.display_name || '', role: r.role, perms: permissionAliases(r.role === 'super' ? Object.keys(PERMS) : JSON.parse(r.perms || '[]')), active: !!r.active, created_at: r.created_at, last_login_at: r.last_login_at });
const rowThread = r => r && ({ id: r.id, name: r.name, email: r.email, phone: r.phone, service: r.service, lang: r.lang, unread: !!r.unread, starred: !!r.starred, last_text: r.last_text, last_from: r.last_from, created_at: r.created_at, updated_at: r.updated_at });
const rowMsg = (r, f) => r && ({ id: r.id, thread_id: r.thread_id, sender: r.sender, author: r.author, body: r.body, form: r.form ? JSON.parse(r.form) : null, reply_to: r.reply_to || '', file: f ? { id: f.id, name: f.name, mime: f.mime, size: f.size } : null, mail_status: r.mail_status, mail_error: r.mail_error ? (['SMTP_REJECTED', 'SMTP_UNCERTAIN', 'SMTP_FAILED'].includes(r.mail_error) ? r.mail_error : 'SMTP_FAILED') : '', created_at: r.created_at });
const rowApplication = r => r && ({ id: r.id, date: r.date, name: r.name, phone: r.phone, dept: r.dept, status: r.status, notes: r.notes, created_at: r.created_at, updated_at: r.updated_at });

// Migrate only the original demo values on read. Preserve all custom edits.
function readSite(value) {
  const d = JSON.parse(value);
  if (d.settings?.phone === '+963 900 000 000') d.settings.phone = '';
  if (d.settings?.email === 'hello@saintra.example') d.settings.email = '';
  for (const f of d.faq || []) {
    if (f.a === 'شركة برمجيات سورية تأسست عام 2026، تعمل في التطبيقات وأنظمة الأعمال والذكاء الاصطناعي والتحول الرقمي.') f.a = 'ساينترا علامة تقنية لشركة Banky Global. بدأ فريقنا في سوريا عام 2026 بتطوير التطبيقات وأنظمة الأعمال وحلول الذكاء الاصطناعي.';
    if (f.a_en === 'A Syrian software company founded in 2026, working in apps, business systems, AI and digital transformation.') f.a_en = 'Saintra is a technology brand of Banky Global. Our team in Syria began developing applications, business systems and AI solutions in 2026.';
  }
  return d;
}

export function createApp({ db, config }) {
  const cfg = { tokenTtlHours: 12, corsOrigins: [], staticDir: '', publicApiUrl: '', trustProxy: false, ...config };
  if (!cfg.jwtSecret || cfg.jwtSecret.length < 32) throw new Error('JWT_SECRET مطلوب، 32 حرفًا على الأقل');
  const loginLimit = rateLimiter({ max: cfg.loginMax ?? 10, windowMs: 15 * 60 * 1000 });
  const staticRoot = cfg.staticDir ? resolve(cfg.staticDir) : '';
  const msgLimit = rateLimiter({ max: cfg.messageMax ?? 5, windowMs: 10 * 60 * 1000 });
  const store = fileStore(cfg.uploadDir || resolve('data', 'uploads'));
  const mediaDir = join(cfg.uploadDir || resolve('data', 'uploads'), 'media'); mkdirSync(mediaDir, { recursive: true });
  const media = { write: (id, b) => writeFileSync(join(mediaDir, id), b), read: id => { const f = join(mediaDir, id.replace(/[^a-f0-9-]/g, '')); return existsSync(f) ? readFileSync(f) : null; } };
  const smtp = cfg.smtp || {};

  const getDoc = () => { const r = db.get("SELECT value FROM content WHERE key = 'site'"); return r ? readSite(r.value) : {}; };
  function checkCertificate(settings) {
    if (!settings?.certificateImage) return;
    const id = settings.certificateImage.slice('/media/'.length);
    if (!db.get('SELECT id FROM media WHERE id = ?', id) || !existsSync(join(mediaDir, id))) throw new HttpError(422, 'صورة الشهادة غير موجودة');
  }
  const putDoc = (d, updatedAt) => db.run("INSERT INTO content (key, value, updated_at) VALUES ('site', ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", JSON.stringify(d), updatedAt);
  const projects = () => db.all('SELECT * FROM projects ORDER BY sort, created_at').map(rowProject);
  const services = () => db.all('SELECT * FROM services ORDER BY sort, created_at').map(rowService);
  db.raw.function('saintra_search_normalize', { deterministic: true }, searchNormalize);

  function ip(req) {
    if (cfg.trustProxy) { const f = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim(); if (f) return f; }
    return req.socket.remoteAddress || 'unknown';
  }
  function cors(req, res) {
    const o = req.headers.origin; if (!o) return;
    if (cfg.corsOrigins.includes('*') || cfg.corsOrigins.includes(o)) {
      res.setHeader('Access-Control-Allow-Origin', cfg.corsOrigins.includes('*') ? '*' : o); res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, If-Match'); res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS'); res.setHeader('Access-Control-Max-Age', '600');
    }
  }
  function send(res, status, data, headers = {}) {
    const body = typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); res.end(body);
  }
  async function body(req, limit) {
    if (!/application\/json/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'أرسل البيانات بصيغة JSON');
    let size = 0; const chunks = [];
    for await (const c of req) { size += c.length; if (size > limit) throw new HttpError(413, 'حجم البيانات كبير جدًا'); chunks.push(c); }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw new HttpError(400, 'صيغة JSON غير صالحة'); }
  }
  function auth(req, perm) {
    const m = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const p = m && verifyToken(m[1], cfg.jwtSecret);
    if (!p) throw new HttpError(401, 'سجّل الدخول أولًا');
    const u = rowUser(db.get('SELECT * FROM users WHERE id = ?', p.sub));
    if (!u || !u.active) throw new HttpError(401, 'الحساب غير موجود أو موقوف');
    if (perm === 'super' ? u.role !== 'super' : perm && !u.perms.includes(perm)) throw new HttpError(403, 'ليست لديك صلاحية لهذا القسم');
    return u;
  }
  const mailFrom = () => { const s = getDoc().settings || {}; return { from: (smtp.from || s.mailFrom || '').trim(), fromName: (smtp.fromName || s.mailFromName || 'ساينترا').trim() }; };
  const mailReady = () => smtpConfigured({ ...smtp, from: mailFrom().from });
  const fileRow = id => id ? db.get('SELECT * FROM files WHERE id = ?', id) : null;
  const threadMsgs = id => db.all('SELECT m.*, a.operation_id AS attempt_id FROM messages m LEFT JOIN smtp_attempts a ON a.message_id = m.id WHERE m.thread_id = ? ORDER BY m.created_at, m.rowid', id).map(r => { const m = rowMsg(r, fileRow(r.file_id)); if (r.mail_status === 'pending' && !r.attempt_id) { m.mail_status = 'uncertain'; m.mail_error = 'SMTP_UNCERTAIN'; } return m; });
  function expireAttempts(threadId) {
    const expired = db.all("SELECT message_id FROM smtp_attempts WHERE thread_id = ? AND state = 'pending' AND lease_until <= ?", threadId, now());
    for (const { message_id } of expired) { db.run("UPDATE smtp_attempts SET state = 'uncertain', updated_at = ? WHERE message_id = ? AND state = 'pending'", now(), message_id); db.run("UPDATE messages SET mail_status = 'uncertain', mail_error = 'SMTP_UNCERTAIN' WHERE id = ? AND mail_status = 'pending'", message_id); }
  }
  const operationError = (code, message) => Object.assign(new HttpError(409, message), { code });
  const check = r => { if (r.error) throw new HttpError(422, r.error); return r.value; };
  const checkRevision = (req, row) => { if (req.headers['if-match'] !== undefined && req.headers['if-match'] !== row.updated_at) throw new HttpError(409, 'تغيّرت البيانات على الخادم. حدّثها وراجع التعديل قبل الحفظ.'); };
  const apiUrlFor = req => cfg.publicApiUrl || `${cfg.trustProxy && req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host}`;

  // ===== المسارات =====
  const routes = [];
  const on = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '/?$'), fn });

  on('GET', '/api/health', () => ({ ok: true, time: now() }));
  on('GET', '/api/search', (req, res, p, url) => {
    const raw = url.searchParams.get('q') || '', q = searchNormalize(raw);
    const offsetText = url.searchParams.get('offset') || '0', limitText = url.searchParams.get('limit') || '20';
    if (raw.length > 200 || !/^\d+$/.test(offsetText) || !/^\d+$/.test(limitText)) throw new HttpError(422, 'نص غير صالح');
    const offset = Number(offsetText), limit = Number(limitText);
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new HttpError(422, 'نص غير صالح');
    if (!q) return { items: [], hasMore: false };
    const doc = getDoc(), categories = SEARCH_CATEGORIES.filter(([id, ar, en]) => [id, ar, en, doc.texts?.[ar]?.ar, doc.texts?.[ar]?.en].some(v => searchNormalize(v).includes(q))).map(c => c[0]);
    const fields = cols => cols.map(col => `instr(saintra_search_normalize(COALESCE(${col}, '')), ?) > 0`).join(' OR ');
    const pf = ['name', 'name_en', 'kind', 'kind_en', 'description', 'description_en', 'cat', "CASE WHEN json_valid(details) THEN json_extract(details, '$.long') END", "CASE WHEN json_valid(details) THEN json_extract(details, '$.long_en') END"], sf = ['name', 'name_en', 'description', 'description_en'];
    const categorySql = categories.length ? ` OR cat IN (${categories.map(() => '?').join(',')})` : '';
    const rows = db.all(`SELECT * FROM (SELECT 'project' AS type, id, name, name_en, sort, created_at FROM projects WHERE ${fields(pf)}${categorySql} UNION ALL SELECT 'service' AS type, id, name, name_en, sort, created_at FROM services WHERE ${fields(sf)}) ORDER BY type DESC, sort, created_at, id LIMIT ? OFFSET ?`, ...pf.map(() => q), ...categories, ...sf.map(() => q), limit + 1, offset);
    const list = projects(), content = buildContent(doc, list, []), slugs = new Map(list.map((item, i) => [item.id, content.projects[i].slug]));
    return { items: rows.slice(0, limit).map(row => ({ type: row.type, id: row.id, name: row.name, name_en: row.name_en, ...(row.type === 'project' ? { slug: slugs.get(row.id) } : {}) })), hasMore: rows.length > limit };
  });
  for (const path of ['/api/projects', '/api/products']) on('GET', path, () => ({ items: projects().map(({ sort, updated_at, ...p }) => p) }));
  on('GET', '/api/services', () => ({ items: services().map(({ sort, updated_at, ...s }) => s) }));
  on('GET', '/api/content', req => buildContent(getDoc(), projects(), services(), { apiUrl: apiUrlFor(req) }));
  on('GET', '/content.js', (req, res) => { send(res, 200, '/* محتوى موقع ساينترا من الخادم */\nwindow.SAINTRA_CONTENT = ' + JSON.stringify(buildContent(getDoc(), projects(), services(), { apiUrl: apiUrlFor(req) })) + ';\n', { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' }); });

  on('POST', '/api/auth/login', async req => {
    const lim = loginLimit(ip(req)); if (!lim.ok) throw new HttpError(429, 'محاولات كثيرة. حاول بعد ربع ساعة.', { 'Retry-After': String(lim.retryAfter) });
    const b = await body(req, 4096); const u = db.get('SELECT * FROM users WHERE username = ?', String(b.username || '').trim());
    if (!u || !verifyPassword(b.password, u.password_hash)) throw new HttpError(401, 'اسم المستخدم أو كلمة المرور غير صحيحة');
    if (!u.active) throw new HttpError(403, 'هذا الحساب موقوف');
    db.run('UPDATE users SET last_login_at = ? WHERE id = ?', now(), u.id);
    const ru = rowUser(u);
    return { token: signToken({ sub: u.id, u: u.username }, cfg.jwtSecret, cfg.tokenTtlHours), user: { username: ru.username, display_name: ru.display_name, role: ru.role, perms: ru.perms } };
  });
  on('GET', '/api/auth/me', req => { const u = auth(req); return { user: { username: u.username, display_name: u.display_name, role: u.role, perms: u.perms } }; });
  on('POST', '/api/auth/password', async req => {
    const u = auth(req), b = await body(req, 4096), row = db.get('SELECT password_hash FROM users WHERE id = ?', u.id);
    if (!verifyPassword(b.current, row.password_hash)) throw new HttpError(401, 'كلمة المرور الحالية غير صحيحة');
    if (String(b.next || '').length < 10) throw new HttpError(422, 'كلمة المرور الجديدة 10 أحرف على الأقل');
    db.run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(b.next), u.id); return { ok: true };
  });

  on('GET', '/api/admin/content', req => { auth(req); const row = db.get("SELECT value, updated_at FROM content WHERE key = 'site'"); return { content: row ? readSite(row.value) : {}, revision: row ? row.updated_at : '0' }; });
  on('PUT', '/api/admin/content', async req => { const u = auth(req); const v = check(contentInput(await body(req, 2 * 1024 * 1024)));
    if (!u.perms.includes('settings')) delete v.settings; // من لا يملك صلاحية الإعدادات تُحفظ نصوصه فقط
    if (!u.perms.includes('content')) { for (const k of ['texts', 'nums', 'departments', 'faq']) delete v[k]; }
    checkCertificate(v.settings);
    if (!Object.keys(v).length) throw new HttpError(403, 'ليست لديك صلاحية لهذا القسم');
    return db.tx(() => {
      const row = db.get("SELECT value, updated_at FROM content WHERE key = 'site'"), revision = row ? row.updated_at : '0';
      if (req.headers['if-match'] !== undefined && req.headers['if-match'] !== revision) throw new HttpError(409, 'تغيّر المحتوى على الخادم. حدّث البيانات وراجع المسودة قبل إعادة الحفظ.');
      const old = row ? JSON.parse(row.value) : {}; if (v.settings) v.settings = { ...(old.settings || {}), ...v.settings };
      if (v.texts) v.texts = preserveFunctionalMessageValues(v.texts, old.texts);
      const d = { ...old, ...v }, nextRevision = nextTimestamp(row && row.updated_at);
      putDoc(d, nextRevision); return { content: d, revision: nextRevision };
    }); });

  for (const [name, table, input, row] of [['projects', 'projects', projectInput, rowProject], ['products', 'projects', projectInput, rowProject], ['services', 'services', serviceInput, rowService]]) {
    const perm = table === 'projects' ? 'projects' : 'content';
    const cols = table === 'projects' ? ['logo', 'name', 'name_en', 'kind', 'kind_en', 'description', 'description_en', 'status', 'cat', 'price', 'details'] : ['orig', 'name', 'name_en', 'description', 'description_en', 'price'];
    on('GET', `/api/admin/${name}`, req => { auth(req); return { items: table === 'projects' ? projects() : services() }; });
    on('POST', `/api/admin/${name}`, async req => { auth(req, perm); const b = await body(req, 8 * 1024 * 1024), v = check(input(b)), id = randomUUID(), t = now();
      const sort = (db.get(`SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM ${table}`) || {}).s || 1;
      db.run(`INSERT INTO ${table} (id, ${cols.join(', ')}, sort, created_at, updated_at) VALUES (?, ${cols.map(() => '?').join(', ')}, ?, ?, ?)`, id, ...cols.map(c => v[c]), sort, t, t);
      return { item: row(db.get(`SELECT * FROM ${table} WHERE id = ?`, id)) }; });
    on('PUT', `/api/admin/${name}/:id`, async (req, res, p) => { auth(req, perm); const v = check(input(await body(req, 8 * 1024 * 1024)));
      return db.tx(() => { const current = db.get(`SELECT * FROM ${table} WHERE id = ?`, p.id); if (!current) throw new HttpError(404, 'غير موجود'); checkRevision(req, current);
        db.run(`UPDATE ${table} SET ${cols.map(c => c + ' = ?').join(', ')}, updated_at = ? WHERE id = ?`, ...cols.map(c => v[c]), nextTimestamp(current.updated_at), p.id);
        return { item: row(db.get(`SELECT * FROM ${table} WHERE id = ?`, p.id)) }; }); });
    on('DELETE', `/api/admin/${name}/:id`, (req, res, p) => { auth(req, perm); return db.tx(() => { const current = db.get(`SELECT * FROM ${table} WHERE id = ?`, p.id); if (!current) throw new HttpError(404, 'غير موجود'); checkRevision(req, current); db.run(`DELETE FROM ${table} WHERE id = ?`, p.id); return { ok: true }; }); });
  }

  on('GET', '/api/admin/applications', req => { auth(req, 'applications'); return { items: db.all('SELECT * FROM applications ORDER BY date DESC, created_at DESC').map(rowApplication) }; });
  on('POST', '/api/admin/applications', async req => { auth(req, 'applications'); const b = await body(req, 32 * 1024), v = check(applicationInput(b)), id = b.id || randomUUID(), t = now();
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw new HttpError(422, 'معرّف طلب التوظيف غير صالح');
    return db.tx(() => { const existing = db.get('SELECT * FROM applications WHERE id = ?', id);
      if (existing) { if (Object.keys(v).some(k => existing[k] !== v[k])) throw new HttpError(409, 'طلب توظيف بالمعرّف نفسه يحتوي بيانات مختلفة'); return { item: rowApplication(existing) }; }
      db.run('INSERT INTO applications (id, date, name, phone, dept, status, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, v.date, v.name, v.phone, v.dept, v.status, v.notes, t, t);
      return { item: rowApplication(db.get('SELECT * FROM applications WHERE id = ?', id)) }; }); });
  on('PUT', '/api/admin/applications/:id', async (req, res, p) => { auth(req, 'applications'); const v = check(applicationInput(await body(req, 32 * 1024)));
    return db.tx(() => { const current = db.get('SELECT * FROM applications WHERE id = ?', p.id); if (!current) throw new HttpError(404, 'طلب التوظيف غير موجود'); checkRevision(req, current);
      db.run('UPDATE applications SET date = ?, name = ?, phone = ?, dept = ?, status = ?, notes = ?, updated_at = ? WHERE id = ?', v.date, v.name, v.phone, v.dept, v.status, v.notes, nextTimestamp(current.updated_at), p.id);
      return { item: rowApplication(db.get('SELECT * FROM applications WHERE id = ?', p.id)) }; }); });
  on('DELETE', '/api/admin/applications/:id', (req, res, p) => { auth(req, 'applications'); return db.tx(() => { const current = db.get('SELECT * FROM applications WHERE id = ?', p.id); if (!current) throw new HttpError(404, 'طلب التوظيف غير موجود'); checkRevision(req, current); db.run('DELETE FROM applications WHERE id = ?', p.id); return { ok: true }; }); });

  on('POST', '/api/admin/restore', async req => {
    auth(req, 'super');
    const b = await body(req, 32 * 1024 * 1024), d = b && b.backup;
    if (b.confirm !== 'REPLACE_SUPPORTED_RECORDS' || !d || d.version !== 2) throw new HttpError(422, 'يلزم تأكيد صريح ونسخة صالحة للاستعادة');
    if (Array.isArray(d.projects) && Array.isArray(d.products) && JSON.stringify(d.projects) !== JSON.stringify(d.products)) throw new HttpError(422, 'قائمتا المشاريع القديمتان مختلفتان؛ راجع النسخة قبل الاستعادة');
    const lists = { projects: d.projects || d.products, services: d.services, applications: d.applications };
    if (Object.values(lists).some(x => !Array.isArray(x) || x.length > 10000)) throw new HttpError(422, 'قوائم النسخة غير صالحة');
    for (const k of Object.keys(lists)) { if (lists[k].some(x => !x || typeof x !== 'object' || Array.isArray(x))) throw new HttpError(422, 'عنصر غير صالح في ' + k); lists[k] = lists[k].filter(x => !x.sample); }
    const ids = new Set(), values = {};
    for (const [k, list] of Object.entries(lists)) {
      ids.clear(); values[k] = list.map((item, index) => {
        const id = String(item.id ?? '');
        if (!/^[A-Za-z0-9_-]{1,80}$/.test(id) || ids.has(id)) throw new HttpError(422, 'معرّف مفقود أو مكرر في ' + k);
        if (item.created_at && Number.isNaN(Date.parse(item.created_at))) throw new HttpError(422, 'تاريخ إنشاء غير صالح في النسخة');
        ids.add(id);
        const value = check(k === 'projects' ? projectInput(item) : k === 'services' ? serviceInput(item) : applicationInput(item));
        return { id, item, value, index };
      });
    }
    if (!d.texts || !d.nums || !Array.isArray(d.departments) || !Array.isArray(d.faq) || !d.settings) throw new HttpError(422, 'محتوى النسخة غير مكتمل');
    const doc = check(contentInput({ texts: d.texts, nums: d.nums, departments: d.departments, faq: d.faq, settings: d.settings }));
    if (doc.departments.length !== d.departments.length || doc.faq.length !== d.faq.length) throw new HttpError(422, 'تحتوي النسخة على قسم أو سؤال غير صالح');
    const saved = await makeRestoreBackup(db, cfg.restoreBackupDir);
    return db.tx(() => {
      auth(req, 'super');
      if (!saved.matches()) throw new HttpError(409, 'تغيّرت قاعدة البيانات أثناء النسخ الاحتياطي. أعد المحاولة');
      const currentContent = db.get("SELECT updated_at FROM content WHERE key = 'site'");
      if (!b.expected || b.expected.content !== (currentContent?.updated_at || '0')) throw new HttpError(409, 'تغيّر المحتوى منذ المزامنة؛ راجعه قبل الاستعادة');
      for (const k of Object.keys(lists)) {
        const current = db.all(`SELECT id, updated_at FROM ${k}`).map(r => [String(r.id), r.updated_at]).sort((a, z) => a[0].localeCompare(z[0]));
        const expected = b.expected[k];
        if (!Array.isArray(expected) || JSON.stringify(current) !== JSON.stringify(expected)) throw new HttpError(409, 'تغيّرت بيانات ' + k + ' منذ المزامنة؛ راجعها قبل الاستعادة');
      }
      for (const p of values.projects) for (const image of JSON.parse(p.value.details).gallery || []) if (image.startsWith('/media/')) { const id = image.slice('/media/'.length); if (!db.get('SELECT id FROM media WHERE id = ?', id) || !existsSync(join(mediaDir, id))) throw new HttpError(422, 'النسخة تشير إلى صورة غير موجودة على الخادم'); }
      const old = Object.fromEntries(Object.keys(lists).map(k => [k, new Map(db.all(`SELECT id, created_at, updated_at FROM ${k}`).map(r => [String(r.id), r]))]));
      const at = now();
      for (const k of Object.keys(lists)) db.run(`DELETE FROM ${k}`);
      const insert = (table, cols, row) => db.run(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...cols.map(c => row[c]));
      for (const [k, records] of Object.entries(values)) for (const r of records) {
        const prev = old[k].get(r.id), row = { ...r.value, id: r.id, created_at: prev?.created_at || (r.item.created_at ? new Date(r.item.created_at).toISOString() : at), updated_at: nextTimestamp(prev?.updated_at), sort: r.index };
        if (k === 'projects') insert(k, ['id','logo','name','name_en','kind','kind_en','description','description_en','status','cat','price','details','sort','created_at','updated_at'], row);
        else if (k === 'services') insert(k, ['id','orig','name','name_en','description','description_en','price','sort','created_at','updated_at'], row);
        else insert(k, ['id','date','name','phone','dept','status','notes','created_at','updated_at'], row);
      }
      const oldDoc = db.get("SELECT value, updated_at FROM content WHERE key = 'site'");
      const previousDoc = oldDoc ? JSON.parse(oldDoc.value) : {};
      doc.texts = preserveFunctionalMessageValues(doc.texts, previousDoc.texts);
      checkCertificate(doc.settings);
      putDoc({ ...previousDoc, ...doc, settings: { ...(previousDoc.settings || {}), ...doc.settings } }, nextTimestamp(oldDoc?.updated_at));
      return { ok: true, counts: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.length])) };
    });
  });

  // ===== رسائل نموذج «ابدأ مشروعك» =====
  async function form(req, maxBytes) {
    const ct = req.headers['content-type'] || '';
    if (/multipart\/form-data/i.test(ct)) { try { return await readMultipart(req, { maxBytes }); } catch (e) { if (e.code === 'too_large') throw new HttpError(413, 'حجم الملف أكبر من 10 ميغابايت'); throw new HttpError(400, 'تعذّرت قراءة النموذج'); } }
    return { fields: await body(req, 64 * 1024), files: [] };
  }
  const s1 = v => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  on('POST', '/api/messages', async (req, res) => {
    const lim = msgLimit(ip(req)); if (!lim.ok) throw new HttpError(429, 'رسائل كثيرة. حاول بعد قليل.', { 'Retry-After': String(lim.retryAfter) });
    const { fields: b, files } = await form(req, MAX_FILE + 256 * 1024);
    if (b.website) return send(res, 201, { ok: true }); // حقل مخفي يملؤه الروبوت فقط
    const name = s1(b.name), email = s1(b.email).toLowerCase(), phone = s1(b.phone), service = s1(b.service), msg = s1(b.message ?? b.msg), lang = b.lang === 'en' ? 'en' : 'ar';
    if (name.length < 2 || name.length > 80) throw new HttpError(422, 'اكتب الاسم الكامل');
    if (!EMAIL_RE.test(email) || email.length > 120) throw new HttpError(422, 'اكتب بريدًا إلكترونيًا صحيحًا');
    if (phone && !/^\+?[0-9 ()-]{7,20}$/.test(phone)) throw new HttpError(422, 'رقم الهاتف غير صالح');
    if (!msg || msg.length > 4000) throw new HttpError(422, 'اكتب تفاصيل المشروع (حتى 4000 حرف)');
    if (service.length > 160) throw new HttpError(422, 'الخدمة غير صالحة');
    if (files.length > 1) throw new HttpError(422, 'ملف واحد فقط في كل رسالة');
    const f = files[0] ? check(checkFile(files[0])) : null;
    const t = now(), fid = f ? store.save(db, f) : null, mid = randomUUID();
    let th = db.get('SELECT * FROM threads WHERE email = ?', email); // العميل نفسه يرجع لمحادثته
    db.tx(() => {
      if (!th) { const id = randomUUID(); db.run('INSERT INTO threads (id, name, email, phone, service, lang, unread, starred, last_text, last_from, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?)', id, name, email, phone, service, lang, msg.slice(0, 200), 'client', t, t); th = { id }; }
      else db.run('UPDATE threads SET name = ?, phone = CASE WHEN ? = \'\' THEN phone ELSE ? END, service = ?, unread = 1, last_text = ?, last_from = ?, updated_at = ? WHERE id = ?', name, phone, phone, service, msg.slice(0, 200), 'client', t, th.id);
      db.run('INSERT INTO messages (id, thread_id, sender, author, body, form, file_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', mid, th.id, 'client', name, msg, JSON.stringify({ name, email, phone, service }), fid, t);
    });
    send(res, 201, { ok: true });
  });
  on('GET', '/api/admin/threads', (req, res, p, url) => { auth(req, 'messages'); const f = url.searchParams.get('filter');
    const where = f === 'unread' ? 'WHERE unread = 1' : f === 'starred' ? 'WHERE starred = 1' : '';
    const items = db.all(`SELECT * FROM threads ${where} ORDER BY updated_at DESC`).map(rowThread);
    return { items, counts: { all: db.get('SELECT COUNT(*) AS n FROM threads').n, unread: db.get('SELECT COUNT(*) AS n FROM threads WHERE unread = 1').n, starred: db.get('SELECT COUNT(*) AS n FROM threads WHERE starred = 1').n }, mail: { ready: mailReady(), from: mailFrom().from } }; });
  on('GET', '/api/admin/threads/:id', (req, res, p, url) => { auth(req, 'messages'); const th = db.get('SELECT * FROM threads WHERE id = ?', p.id); if (!th) throw new HttpError(404, 'المحادثة غير موجودة');
    db.tx(() => expireAttempts(p.id));
    if (url.searchParams.get('peek') !== '1' && th.unread) { db.run('UPDATE threads SET unread = 0 WHERE id = ?', p.id); th.unread = 0; }
    return { thread: rowThread(th), messages: threadMsgs(p.id) }; });
  on('PATCH', '/api/admin/threads/:id', async (req, res, p) => { auth(req, 'messages'); const b = await body(req, 4096), set = [], vals = [];
    for (const k of ['unread', 'starred']) if (b[k] !== undefined) { set.push(k + ' = ?'); vals.push(b[k] ? 1 : 0); }
    if (!set.length) throw new HttpError(422, 'لا يوجد ما يُحدَّث');
    const r = db.run(`UPDATE threads SET ${set.join(', ')} WHERE id = ?`, ...vals, p.id); if (!r.changes) throw new HttpError(404, 'المحادثة غير موجودة');
    return { thread: rowThread(db.get('SELECT * FROM threads WHERE id = ?', p.id)) }; });
  on('DELETE', '/api/admin/threads/:id', (req, res, p) => { auth(req, 'super');
    const ids = db.all('SELECT file_id FROM messages WHERE thread_id = ? AND file_id IS NOT NULL', p.id).map(r => r.file_id);
    const r = db.run('DELETE FROM threads WHERE id = ?', p.id); if (!r.changes) throw new HttpError(404, 'المحادثة غير موجودة');
    ids.forEach(id => { db.run('DELETE FROM files WHERE id = ?', id); store.remove(id); }); return { ok: true }; });
  on('GET', '/api/admin/threads/:id/operations/:operationId', (req, res, p) => {
    auth(req, 'reply'); db.tx(() => expireAttempts(p.id));
    const attempt = db.get('SELECT * FROM smtp_attempts WHERE thread_id = ? AND operation_id = ?', p.id, p.operationId);
    if (!attempt) throw new HttpError(404, 'عملية الإرسال غير موجودة');
    const message = db.get('SELECT * FROM messages WHERE id = ?', attempt.message_id);
    return { operation_id: attempt.operation_id, state: attempt.state, message: rowMsg(message, fileRow(message.file_id)) };
  });
  on('POST', '/api/admin/threads/:id/messages', async (req, res, p) => {
    const u = auth(req, 'reply'), th = db.get('SELECT * FROM threads WHERE id = ?', p.id); if (!th) throw new HttpError(404, 'المحادثة غير موجودة');
    const { fields: b, files } = await form(req, MAX_FILE + 256 * 1024);
    const text = s1(b.body), replyTo = s1(b.reply_to), operation = s1(b.operation_id) || randomUUID();
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(operation)) throw new HttpError(422, 'معرّف عملية الإرسال غير صالح');
    if (files.length > 1) throw new HttpError(422, 'ملف واحد فقط في كل رد');
    const f = files[0] ? check(checkFile(files[0])) : null;
    if (!text && !f) throw new HttpError(422, 'اكتب ردًا أو أرفق ملفًا');
    if (text.length > 8000) throw new HttpError(422, 'الرد طويل جدًا');
    const quoted = replyTo ? db.get('SELECT * FROM messages WHERE id = ? AND thread_id = ?', replyTo, p.id) : null;
    if (replyTo && !quoted) throw new HttpError(422, 'الرسالة التي ترد عليها غير موجودة');
    const fingerprint = createHash('sha256').update(JSON.stringify([p.id, text, replyTo, f?.name || '', f?.mime || ''])).update(f?.data || Buffer.alloc(0)).digest('hex');
    db.tx(() => expireAttempts(p.id));
    let fid = null, prepared;
    try { prepared = db.tx(() => {
      const existing = db.get('SELECT * FROM smtp_attempts WHERE operation_id = ?', operation);
      if (existing) { if (existing.thread_id !== p.id || existing.fingerprint !== fingerprint) throw operationError('OPERATION_CONFLICT', 'معرّف العملية مستخدم لرد مختلف'); return { existing }; }
      const active = db.get("SELECT * FROM smtp_attempts WHERE thread_id = ? AND fingerprint = ? AND state IN ('pending','uncertain') ORDER BY CASE state WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC LIMIT 1", p.id, fingerprint);
      if (active?.state === 'pending') throw operationError('DELIVERY_IN_PROGRESS', 'إرسال الرد نفسه قيد المعالجة');
      const legacy = db.all("SELECT m.file_id FROM messages m LEFT JOIN smtp_attempts a ON a.message_id = m.id WHERE m.thread_id = ? AND m.sender = 'team' AND m.body = ? AND m.reply_to = ? AND m.mail_status = 'pending' AND a.message_id IS NULL", p.id, text, replyTo).some(m => {
        if (!m.file_id) return !f;
        if (!f) return false;
        const info = fileRow(m.file_id), data = store.read(m.file_id);
        return !!(info && info.name === f.name && info.mime === f.mime && (!data || data.equals(f.data)));
      });
      if ((active?.state === 'uncertain' || legacy) && b.acknowledge_uncertain !== 'true' && b.acknowledge_uncertain !== true) throw operationError('DUPLICATE_DELIVERY_RISK', 'قد يكون الرد السابق أُرسل. أكّد احتمال التكرار قبل إعادة الإرسال.');
      const t = now(), id = randomUUID(), author = u.display_name || u.username, lease = new Date(Date.now() + SEND_DEADLINE_MS + 45000).toISOString();
      fid = f ? store.save(db, f) : null;
      db.run('INSERT INTO messages (id, thread_id, sender, author, body, reply_to, file_id, mail_status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, p.id, 'team', author, text, quoted ? quoted.id : '', fid, 'pending', t);
      db.run('INSERT INTO smtp_attempts (operation_id, thread_id, message_id, fingerprint, state, lease_until, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', operation, p.id, id, fingerprint, 'pending', lease, t, t);
      db.run('UPDATE threads SET unread = 0, last_text = ?, last_from = ?, updated_at = ? WHERE id = ?', (text || (f ? '📎 ' + f.name : '')).slice(0, 200), 'team', t, p.id);
      return { id, lease };
    }); } catch (e) { if (fid) store.remove(fid); throw e; }
    if (prepared.existing) { const m = db.get('SELECT * FROM messages WHERE id = ?', prepared.existing.message_id); return { operation_id: operation, message: rowMsg(m, fileRow(m.file_id)), replayed: true }; }
    let result = { state: 'not_configured', code: '' };
    if (mailReady()) {
      const { from, fromName } = mailFrom(), en = th.lang === 'en';
      const q = quoted ? (en ? '\n\n— In reply to your message:\n> ' : '\n\n— ردًا على رسالتك:\n> ') + String(quoted.body || '').slice(0, 600).replace(/\n/g, '\n> ') : '';
      result = await sendMail(smtp, { from, fromName, to: th.email, subject: en ? 'Saintra: reply to your request' : 'ساينترا: رد على طلبك', text: (text || (en ? 'Please find the attached file.' : 'تجد الملف المرفق.')) + q, messageId: '<' + prepared.id + '@saintra.local>', attachment: f ? { name: f.name, mime: f.mime, data: f.data } : null });
    }
    db.tx(() => {
      const current = db.get('SELECT * FROM smtp_attempts WHERE operation_id = ?', operation);
      if (!current || current.state !== 'pending') return;
      if (current.lease_until <= now()) result = { state: 'uncertain', code: 'SMTP_UNCERTAIN' };
      db.run('UPDATE smtp_attempts SET state = ?, updated_at = ? WHERE operation_id = ? AND state = ?', result.state, now(), operation, 'pending');
      db.run('UPDATE messages SET mail_status = ?, mail_error = ? WHERE id = ?', result.state, result.code, prepared.id);
    });
    const m = db.get('SELECT * FROM messages WHERE id = ?', prepared.id);
    return { operation_id: operation, message: rowMsg(m, fileRow(m.file_id)), replayed: false };
  });
  on('GET', '/api/admin/files/:id', (req, res, p) => { auth(req, 'messages'); const f = fileRow(p.id), data = f && store.read(f.id); if (!data) throw new HttpError(404, 'الملف غير موجود');
    res.writeHead(200, { 'Content-Type': f.mime, 'Content-Length': data.length, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; sandbox" }); res.end(data); });
  // ===== صور المنتجات العامة (معرض الصور) =====
  async function uploadImage(req, permission) {
    auth(req, permission);
    const { files } = await form(req, 5 * 1024 * 1024 + 64 * 1024); const f0 = files[0];
    if (!f0 || files.length > 1) throw new HttpError(422, 'أرسل صورة واحدة');
    const f = check(checkFile(f0)); if (!/^image\/(png|jpeg|webp)$/.test(f.mime)) throw new HttpError(422, 'الصورة يجب أن تكون PNG أو JPG أو WebP');
    if (f.data.length > 5 * 1024 * 1024) throw new HttpError(413, 'حجم الصورة أكبر من 5 ميغابايت');
    const id = randomUUID(); media.write(id, f.data); db.run('INSERT INTO media (id, mime, size, created_at) VALUES (?, ?, ?, ?)', id, f.mime, f.data.length, now());
    return { url: '/media/' + id };
  }
  on('POST', '/api/admin/media', req => uploadImage(req, 'projects'));
  on('POST', '/api/admin/certificate', req => uploadImage(req, 'settings'));
  on('GET', '/media/:id', (req, res, p) => { const r = /^[a-f0-9-]{36}$/.test(p.id) && db.get('SELECT * FROM media WHERE id = ?', p.id), data = r && media.read(p.id); if (!data) throw new HttpError(404, 'الصورة غير موجودة');
    res.writeHead(200, { 'Content-Type': r.mime, 'Content-Length': data.length, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cross-Origin-Resource-Policy': 'cross-origin' }); res.end(data); });
  on('GET', '/api/admin/mail', req => { auth(req, 'messages'); return { ready: mailReady(), from: mailFrom().from, fromName: mailFrom().fromName, server: !!smtp.host }; });

  // ===== المشرفون (للسوبر أدمن فقط) =====
  const permsIn = list => { if (!Array.isArray(list)) throw new HttpError(422, 'الصلاحيات غير صالحة'); list = list.map(x => x === 'products' ? 'projects' : x); const bad = list.filter(x => !PERMS[x]); if (bad.length) throw new HttpError(422, 'صلاحية غير معروفة: ' + bad.join('، ')); return [...new Set(list)]; };
  on('GET', '/api/admin/users', req => { auth(req, 'super'); return { items: db.all('SELECT * FROM users ORDER BY id').map(rowUser), perms: PERMS }; });
  on('POST', '/api/admin/users', async req => { auth(req, 'super'); const b = await body(req, 8192);
    const username = s1(b.username), pw = String(b.password || ''), dn = s1(b.display_name);
    if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) throw new HttpError(422, 'اسم المستخدم بالإنجليزي من 3 إلى 40 حرفًا (حروف وأرقام و . _ -)');
    if (pw.length < 10) throw new HttpError(422, 'كلمة المرور 10 أحرف على الأقل');
    if (dn.length > 80) throw new HttpError(422, 'الاسم طويل');
    if (db.get('SELECT id FROM users WHERE username = ?', username)) throw new HttpError(409, 'اسم المستخدم مستخدم من قبل');
    const r = db.run('INSERT INTO users (username, password_hash, created_at, role, perms, display_name, active) VALUES (?, ?, ?, ?, ?, ?, 1)', username, hashPassword(pw), now(), 'admin', JSON.stringify(permsIn(b.perms || [])), dn);
    return { item: rowUser(db.get('SELECT * FROM users WHERE id = ?', Number(r.lastInsertRowid))) }; });
  on('PATCH', '/api/admin/users/:id', async (req, res, p) => { const me = auth(req, 'super'), b = await body(req, 8192), u = db.get('SELECT * FROM users WHERE id = ?', Number(p.id));
    if (!u) throw new HttpError(404, 'المشرف غير موجود');
    const set = [], vals = [];
    if (b.display_name !== undefined) { const dn = s1(b.display_name); if (dn.length > 80) throw new HttpError(422, 'الاسم طويل'); set.push('display_name = ?'); vals.push(dn); }
    if (b.perms !== undefined) { if (u.role === 'super') throw new HttpError(422, 'السوبر أدمن يملك كل الصلاحيات'); set.push('perms = ?'); vals.push(JSON.stringify(permsIn(b.perms))); }
    if (b.active !== undefined) { if (u.id === me.id) throw new HttpError(422, 'لا يمكنك إيقاف حسابك'); set.push('active = ?'); vals.push(b.active ? 1 : 0); }
    if (b.password !== undefined) { if (String(b.password).length < 10) throw new HttpError(422, 'كلمة المرور 10 أحرف على الأقل'); set.push('password_hash = ?'); vals.push(hashPassword(b.password)); }
    if (!set.length) throw new HttpError(422, 'لا يوجد ما يُحدَّث');
    db.run(`UPDATE users SET ${set.join(', ')} WHERE id = ?`, ...vals, u.id); return { item: rowUser(db.get('SELECT * FROM users WHERE id = ?', u.id)) }; });
  on('DELETE', '/api/admin/users/:id', (req, res, p) => { const me = auth(req, 'super'), u = db.get('SELECT * FROM users WHERE id = ?', Number(p.id));
    if (!u) throw new HttpError(404, 'المشرف غير موجود'); if (u.id === me.id) throw new HttpError(422, 'لا يمكنك حذف حسابك'); if (u.role === 'super') throw new HttpError(422, 'لا يُحذف حساب السوبر أدمن');
    db.run('DELETE FROM users WHERE id = ?', u.id); return { ok: true }; });

  async function serveStatic(req, res, path) {
    if (!staticRoot || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
    let rel; try { rel = decodeURIComponent(path); } catch { return false; }
    if (rel.includes('\0')) return false;
    let file = normalize(join(staticRoot, rel));
    if (file !== staticRoot && !file.startsWith(staticRoot + sep)) return false;
    // لا تُقدَّم ملفات الخادم نفسه ولا الملفات المخفية
    const parts = file.slice(staticRoot.length).split(sep).filter(Boolean);
    if (parts.some(x => x.startsWith('.')) || parts[0] === 'backend') return false;
    try { let st = await stat(file); if (st.isDirectory()) { file = join(file, 'index.html'); st = await stat(file); } if (!st.isFile()) return false; } catch { return false; }
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': extname(file) === '.html' ? 'no-cache' : 'public, max-age=3600' });
    res.end(req.method === 'HEAD' ? undefined : data); return true;
  }

  return async function handler(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin'); res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    const url = new URL(req.url, 'http://local');
    try {
      cors(req, res);
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
      for (const r of routes) { if (r.method !== req.method && !(r.method === 'GET' && req.method === 'HEAD')) continue; const m = url.pathname.match(r.re); if (!m) continue;
        const out = await r.fn(req, res, m.groups || {}, url); if (!res.headersSent && out !== undefined) send(res, 200, out); return; }
      if (url.pathname.startsWith('/api/')) throw new HttpError(404, 'المسار غير موجود');
      if (await serveStatic(req, res, url.pathname)) return;
      const dashboardPage = /^\/dashboard\/(?:overview|messages|projects|roadmap|services|departments|faq|applications|users|settings|pages\/(?:home|navbar|footer|contact|services|enterprise|projects|roadmap|about|careers|tech|faq|privacy|terms|legal|general))\/?$/.test(url.pathname);
      if (dashboardPage && await serveStatic(req, res, '/dashboard/index.html')) return;
      // Serve the public entry point only for public page URLs, never for API or missing assets.
      const publicPage = /^\/(?:projects(?:\/[^/]+)?|services|enterprise|roadmap|about|careers|tech|faq|privacy|terms|contact|legal)\/?$/.test(url.pathname);
      const htmlPage = !/\.[^/]+\/?$/.test(url.pathname) || /\btext\/html\b/i.test(req.headers.accept || '');
      if (publicPage && htmlPage && await serveStatic(req, res, '/index.html')) return;
      send(res, 404, { error: 'غير موجود' });
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: e.message, ...(e.code ? { code: e.code } : {}) }, e.extra || {});
      console.error(e); send(res, 500, { error: 'خطأ في الخادم' });
    }
  };
}

// أول تشغيل: حساب المدير من متغيرات البيئة، وبيانات الموقع الأصلية
export function bootstrap(db, { adminUser, adminPass, seed }) {
  const notes = [];
  if (!db.get('SELECT id FROM users LIMIT 1')) {
    if (adminUser && adminPass) {
      if (String(adminPass).length < 10) throw new Error('ADMIN_PASSWORD يجب أن تكون 10 أحرف على الأقل');
      db.run('INSERT INTO users (username, password_hash, created_at, role) VALUES (?, ?, ?, ?)', adminUser, hashPassword(adminPass), now(), 'super'); notes.push('أُنشئ حساب السوبر أدمن: ' + adminUser);
    } else notes.push('لا يوجد مستخدم بعد. ضع ADMIN_USERNAME وADMIN_PASSWORD في ملف .env ثم أعد التشغيل.');
  }
  if (seed && !db.get('SELECT id FROM projects LIMIT 1') && !db.get('SELECT id FROM services LIMIT 1') && !db.get("SELECT key FROM content WHERE key = 'site'")) {
    db.tx(() => {
      const t = now();
      (seed.projects || seed.products || []).forEach((p, i) => db.run('INSERT INTO projects (id, logo, name, name_en, kind, kind_en, description, description_en, status, cat, price, sort, created_at, updated_at, details) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', randomUUID(), p.logo || '', p.name, p.name_en || '', p.kind || '', p.kind_en || '', p.desc || '', p.desc_en || '', p.status || 'dev', p.cat || 'trade', p.price || '', i + 1, t, t, JSON.stringify(p.details || {})));
      (seed.services || []).forEach((s, i) => db.run('INSERT INTO services (id, orig, name, name_en, description, description_en, price, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', randomUUID(), s.orig || s.name, s.name, s.name_en || '', s.desc || '', s.desc_en || '', s.price || '', i + 1, t, t));
      if (seed.content && !db.get("SELECT key FROM content WHERE key = 'site'")) db.run("INSERT INTO content (key, value, updated_at) VALUES ('site', ?, ?)", JSON.stringify(seed.content), t);
    });
    notes.push('أُضيفت مشاريع الموقع وخدماته الأصلية');
  }
  return notes;
}
