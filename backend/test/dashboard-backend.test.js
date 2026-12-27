import { FUNCTIONAL_MESSAGE_KEYS } from '../src/functional-messages.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { openDb, migrate } from '../src/db.js';
import { createApp, bootstrap } from '../src/app.js';

const dashboard = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dashboard', 'index.html'), 'utf8');
const start = dashboard.indexOf('const SAME_ORIGIN_API = '), end = dashboard.indexOf('const online = ', start);

async function setup({ remembered = '', token = '', health = false, content = '' } = {}) {
  const calls = [], c = {
    location: { protocol: 'http:', origin: 'http://site.test' }, APIKEY: 'api', TOKKEY: 'token', URL, DB: { applicationDrafts: [] }, uid: () => 'draft-id',
    localStorage: { getItem: () => JSON.stringify({ url: remembered }) },
    sessionStorage: { getItem: key => key === 'token' ? token : JSON.stringify({ username: 'admin' }) },
    fetch: async (url, opts) => { calls.push({ url, opts }); return url.endsWith('/api/health') ? { ok: health, json: async () => ({ ok: health }) } : { ok: !!content, text: async () => content }; }
  };
  vm.createContext(c); vm.runInContext(dashboard.slice(start, end) + '\nthis.configure = configureBackend; this.apiState = API; this.discovered = () => backendDiscovered;', c);
  await c.configure(); return { c, calls };
}

test('same-origin backend is discovered and tokens are never sent to another backend', async () => {
  const { c, calls } = await setup({ remembered: 'http://old.test', token: 'old-token', health: true });
  assert.equal(c.apiState.url, 'http://site.test'); assert.equal(c.apiState.token, ''); assert.equal(c.discovered(), true);
  assert.equal(calls.length, 1); assert.equal(calls[0].opts.headers, undefined);
  const same = await setup({ remembered: 'http://site.test', token: 'same-token', health: true });
  assert.equal(same.c.apiState.token, 'same-token');
});

test('site content can identify a separate backend without evaluating its script', async () => {
  const content = 'window.SAINTRA_CONTENT = {"settings":{"apiUrl":"https://api.example.test","note":"quoted } brace"}}; window.bad = true;';
  const { c } = await setup({ remembered: 'https://api.example.test', token: 'saved-token', content });
  assert.equal(c.apiState.url, 'https://api.example.test'); assert.equal(c.apiState.token, 'saved-token'); assert.equal(c.bad, undefined);
});

test('a fresh dashboard signs in to the discovered backend and syncs a safe draft', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'saintra-dashboard-auth-')), db = openDb(':memory:'); migrate(db);
  bootstrap(db, { adminUser: 'integration-admin', adminPass: 'integration-password' });
  const server = createServer(createApp({ db, config: { jwtSecret: 'x'.repeat(40), uploadDir: dir } }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const origin = 'http://127.0.0.1:' + server.address().port, local = new Map(), session = new Map(), messages = [];
    const storage = map => ({ getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) });
    const key = 'hero-auth-integration', draft = { ar: 'عنوان الاختبار', en: 'Integration title' };
    let failContent = false; const calls = [];
    const request = (...args) => { calls.push(String(args[0])); if (failContent && String(args[0]).endsWith('/api/admin/content')) { failContent = false; throw new Error('simulated network failure'); } return fetch(...args); };
    const c = { FUNCTIONAL_MESSAGE_KEYS, location: { protocol: 'http:', origin }, APIKEY: 'api', TOKKEY: 'token', KEY: 'dashboard', URL, fetch: request, JSON, Promise,
      DB: { texts: {}, nums: {}, settings: {}, departments: [], faq: [], projects: [], services: [], applications: [{ id: 'legacy-record' }], applicationDrafts: [{ id: 'legacy-draft' }], pageTextDrafts: { [key]: draft }, pageTextBases: {}, pageTextConflicts: {}, pageValueDrafts: {} },
      uid: () => 'draft-id', localStorage: storage(local), sessionStorage: storage(session), fresh: () => ({ settings: {} }),
      toast: s => messages.push(s), $: () => null, tr: s => s, can: () => true, save() {}, memOnly: false, MSG: {}, clearInterval() {}, setTimeout, showSignIn() {}, renderNav() {}, cur: 'page:home' };
    c.hasTextDraft = key => Object.prototype.hasOwnProperty.call(c.DB.pageTextDrafts, key);
    const end = dashboard.indexOf('/* ===== ملف المحتوى', start);
    vm.createContext(c); vm.runInContext(dashboard.slice(start, end) + '\nthis.configure = configureBackend; this.signIn = login; this.signOut = logout; this.sync = pull; this.retry = retryBackend; this.status = () => ({ ready: ready(), discovered: backendDiscovered, token: API.token });', c);
    await c.configure(); assert.equal(c.status().discovered, true); assert.equal(c.status().ready, false);
    assert.equal(db.get("SELECT value FROM content WHERE key='site'"), undefined);
    await c.signIn(origin, 'integration-admin', 'integration-password');
    assert.equal(c.status().ready, true); assert.ok(c.status().token);
    assert.ok(!calls.some(url => url.includes('/api/admin/applications')));
    assert.equal(c.DB.applications[0].id, 'legacy-record'); assert.equal(c.DB.applicationDrafts[0].id, 'legacy-draft');
    assert.equal(JSON.parse(db.get("SELECT value FROM content WHERE key='site'").value).texts[key].ar, draft.ar);
    assert.equal((await (await fetch(origin + '/api/content')).json()).ar[key], draft.ar);
    assert.equal(c.DB.pageTextDrafts[key], undefined);
    failContent = true; await assert.rejects(c.sync(), /simulated network failure/); assert.equal(c.status().ready, false);
    await c.retry(); assert.equal(c.status().ready, true); assert.ok(c.status().token);
    await c.configure(); assert.equal(c.status().ready, true); assert.ok(c.status().token);
    c.signOut(false); await c.configure(); assert.equal(c.status().ready, false); assert.equal(c.status().token, '');
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('settings forms retain concurrent server changes outside the edited fields', () => {
  const first = dashboard.indexOf('function settingsPatch('), last = dashboard.indexOf('/* ===== الإعدادات والتصدير', first);
  const c = {}; vm.createContext(c); vm.runInContext(dashboard.slice(first, last) + '\nthis.patch = settingsPatch;', c);
  const result = c.patch({ phone: 'new phone', email: 'old email' }, { phone: 'old phone', email: 'old email' }, { phone: 'old phone', email: 'old email' }, { phone: 'server phone', email: 'server email' });
  assert.equal(result.changes.phone, 'new phone'); assert.equal(result.changes.email, undefined); assert.deepEqual(Array.from(result.conflicts), ['phone']);
});

test('sign-in keeps the current editor and reports failures without clearing the draft', async () => {
  const first = dashboard.indexOf('function showSignIn()'), last = dashboard.indexOf("addEventListener('popstate'", first);
  const dialog = { open: false, showModal() { this.open = true; }, close() { this.open = false; } }, error = { hidden: true, textContent: '' }, submit = { disabled: false };
  const form = { elements: { p: { value: 'password' } } }, nodes = { authDialog: dialog, authError: error, authForm: form, authSubmit: submit, authClose: {}, authLater: {}, dlg: { open: false }, view: { querySelector: () => ({}) } };
  let signedIn = false, goCount = 0, renders = 0;
  const c = { $: id => nodes[id], backendDiscovered: true, online: () => signedIn, API: { url: 'http://site.test' }, cur: 'page:home', isEn: () => true,
    FormData: class { get(key) { return key === 'u' ? 'admin' : 'password'; } }, login: async () => { if (!signedIn) throw new Error('invalid credentials'); },
    setConn() {}, go() { goCount++; }, renderNav() { renders++; }, toast() {} };
  vm.createContext(c); vm.runInContext(dashboard.slice(first, last) + '\nthis.show = showSignIn;', c); c.show(); assert.equal(dialog.open, true);
  await form.onsubmit({ preventDefault() {}, target: form }); assert.equal(error.hidden, false); assert.match(error.textContent, /Sign-in failed/); assert.equal(form.elements.p.value, 'password');
  signedIn = true; await form.onsubmit({ preventDefault() {}, target: form }); assert.equal(dialog.open, false); assert.equal(form.elements.p.value, ''); assert.equal(renders, 1); assert.equal(goCount, 0);
});


test('reply operation identifiers survive reloads and recover terminal outcomes', async () => {
  const start = dashboard.indexOf('const replyOperationKey ='), end = dashboard.indexOf('async function sendReply()', start), store = new Map(), toasts = [];
  const localStorage = { getItem: k => store.get(k) || null, setItem: (k,v) => store.set(k,v), removeItem: k => store.delete(k) };
  const c = { API: { url: 'http://site.test' }, localStorage, Uint8Array, crypto: { getRandomValues: b => { b.fill(7); return b; } }, MSG: { msgs: [{ id: 'm1', mail_status: 'pending' }] },
    api: async () => ({ state: 'uncertain', message: { id: 'm1', mail_status: 'uncertain' } }), toast: x => toasts.push(x) };
  vm.createContext(c); vm.runInContext(dashboard.slice(start,end) + '\nthis.op = replyOperation; this.recover = recoverReplyOperation;', c);
  const id = c.op('thread1'); assert.equal(c.op('thread1'), id); assert.equal(store.size, 1);
  await c.recover('thread1'); assert.equal(c.MSG.msgs[0].mail_status, 'uncertain'); assert.equal(store.size, 0); assert.match(toasts[0], /غير مؤكدة/);
});

test('dashboard requires acknowledgement before retrying an uncertain reply', async () => {
  const start = dashboard.indexOf('const replyOperationKey ='), end = dashboard.indexOf('function addSampleThreads()', start), storage = new Map(), calls = [], toasts = [];
  const localStorage = { getItem: k => storage.get(k) || null, setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k) };
  const controls = { mtx: { value: 'A reply', style: {} }, mSend: { disabled: false } };
  let approved = false;
  const c = { API: { url: 'http://site.test' }, localStorage, Uint8Array, crypto: { getRandomValues: b => { b.fill(8); return b; } },
    MSG: { busy: false, cur: 'thread1', threads: [{ id: 'thread1' }], msgs: [], reply: null, file: null },
    $: id => controls[id], liveOn: () => false, online: () => true, tr: x => x, confirm: () => approved,
    FormData: class { constructor() { this.values = {}; } append(k,v) { this.values[k] = v; } },
    apiForm: async (_method, _path, fd) => { calls.push({ ...fd.values }); if (!fd.values.acknowledge_uncertain) throw Object.assign(new Error('risk'), { code: 'DUPLICATE_DELIVERY_RISK' }); return { message: { id: 'm2', mail_status: 'sent' } }; },
    loadThreads: async () => {}, drawList() {}, drawMsgs() {}, drawQuote() {}, drawFile() {}, toast: x => toasts.push(x) };
  vm.createContext(c); vm.runInContext(dashboard.slice(start,end) + '\nthis.sendReply = sendReply;', c);
  await c.sendReply(); assert.equal(calls.length, 1); assert.equal(c.MSG.msgs.length, 0); assert.equal(controls.mtx.value, 'A reply'); assert.equal(controls.mSend.disabled, false);
  approved = true; await c.sendReply(); assert.equal(calls.length, 3); assert.equal(calls[2].acknowledge_uncertain, 'true'); assert.equal(c.MSG.msgs[0].mail_status, 'sent'); assert.equal(storage.size, 0);
});


test('service deletion modal cancels or confirms without changing other deletion flows', async () => {
  const start = dashboard.indexOf('function confirmServiceDeletion('), end = dashboard.indexOf('/* خارطة المشاريع:', start);
  let click, onClose, nativeCalls = 0, fail = false; const calls = [], notices = [], name = { textContent: '' };
  const dialog = { open: false, returnValue: '', addEventListener(_type, fn) { onClose = fn; }, showModal() { this.open = true; }, finish(value) { this.returnValue = value; this.open = false; onClose(); } };
  const c = { $: id => id === 'serviceDeleteDialog' ? dialog : name, isEn: () => true,
    DB: { services: [{ id: 's1', name: 'خدمة', name_en: 'Service name', updated_at: 'rev1' }], projects: [{ id: 'p1', name: 'Project' }] },
    COLS: { services: { remote: 'services' }, projects: { remote: 'projects' } }, document: { addEventListener(_type, fn) { click = fn; } },
    confirm: () => { nativeCalls++; return false; }, ready: () => true, api: async (...args) => { calls.push(args); if (fail) throw new Error('conflict'); },
    save() {}, toast: text => notices.push(text), go() {}, pushContent: async () => true, reportNotReady() {} };
  vm.createContext(c); vm.runInContext(dashboard.slice(start,end), c);
  const event = id => ({ target: { closest: selector => selector === '[data-del]' ? { dataset: { del: id } } : null } });
  let pending = click(event('services:s1')); assert.equal(dialog.open, true); assert.equal(name.textContent, 'Service name'); dialog.finish('cancel'); await pending;
  assert.equal(c.DB.services.length, 1); assert.equal(calls.length, 0); assert.equal(nativeCalls, 0);
  fail = true; pending = click(event('services:s1')); dialog.finish('delete'); await pending; assert.equal(c.DB.services.length, 1); assert.match(notices.at(-1), /لم يُحذف/);
  fail = false; pending = click(event('services:s1')); dialog.finish('delete'); await pending; assert.equal(c.DB.services.length, 0); assert.equal(notices.at(-1), 'تم الحذف');
  assert.equal(calls.at(-1)[0], 'DELETE'); assert.equal(calls.at(-1)[1], '/api/admin/services/s1'); assert.equal(calls.at(-1)[3]['If-Match'], 'rev1');
  await click(event('projects:p1')); assert.equal(nativeCalls, 1); assert.equal(dialog.open, false); assert.equal(c.DB.projects.length, 1);
});
