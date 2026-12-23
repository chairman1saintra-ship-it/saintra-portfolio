import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { buildContent } from '../src/content.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dashboard = readFileSync(join(root, 'dashboard', 'index.html'), 'utf8');
const site = readFileSync(join(root, 'index.html'), 'utf8');
const hero = 'نبني المستقبل الرقمي لسوريا';
const saveCode = dashboard.slice(dashboard.indexOf('  const saveSec = async i =>'), dashboard.indexOf("  $('view').oninput", dashboard.indexOf('  const saveSec = async i =>')));
const accessorCode = dashboard.slice(dashboard.indexOf('const hasTextDraft = '), dashboard.indexOf('const nv = '));
const pullCode = dashboard.slice(dashboard.indexOf('async function pull() {'), dashboard.indexOf('async function login('));

function saveHarness(includeValues = false) {
  const messages = [], value = { ar: 'عنوان عربي محفوظ', en: 'Edited title', num: '7', setting: 'new@example.test' };
  const arabic = { dataset: { k: hero }, get value() { return value.ar; } };
  const row = { querySelector: s => s === '[data-l=ar]' ? arabic : s === '[data-l=en]' ? { value: value.en } : null };
  const numeric = { dataset: { num: 'home:0', def: '1' }, get value() { return value.num; } };
  const setting = { dataset: { set: 'email' }, get value() { return value.setting; } };
  const numRow = { querySelector: s => s === '[data-num]' ? numeric : null };
  const settingRow = { querySelector: s => s === '[data-set]' ? setting : null };
  const section = { querySelectorAll: s => s === '.fr' ? [row, ...(includeValues ? [numRow, settingRow] : [])] : [] };
  const context = {
    DB: { texts: {}, pageTextDrafts: {}, pageTextBases: {}, pageTextConflicts: {}, applicationDrafts: [], applications: [], nums: {}, settings: {}, projects: [], services: [], orders: [] },
    id: 'home', cur: 'page:home', st: 0, clearTimeout() {}, secEl: () => section, rerender() {},
    en: () => 'Original title', save() {}, toast: text => messages.push(text), reportNotReady: () => messages.push('لم يُنشر؛ يلزم تسجيل الدخول'), online: () => false, ready: () => false, confirm: () => true, tr: x => x,
    API: { token: 'test', url: 'http://example.test' }, TOKKEY: 'test', sessionStorage: { setItem() {} }, setConn() {}, can: () => false, mapOrder: x => x, preserveLocalData() {}, fresh: () => ({ settings: {} }), storedBackend: '', serverReady: false
  };
  vm.createContext(context);
  vm.runInContext(accessorCode + '\n' + saveCode + '\n' + pullCode + '\nthis.saveSec = saveSec; this.pull = pull; this.tv = tv;', context);
  return { context, messages, value };
}

test('local title drafts survive server pull and publish only on confirmed re-save', async () => {
  const h = saveHarness(), c = h.context;
  await c.saveSec(0);
  assert.equal(c.DB.pageTextDrafts[hero].ar, 'عنوان عربي محفوظ');
  assert.match(h.messages.at(-1), /لم يُنشر/);
  c.api = async (_method, path) => path === '/api/auth/me' ? { user: { role: 'super' } } : path === '/api/admin/content' ? { content: { texts: {} } } : { items: [] };
  await c.pull();
  assert.equal(c.DB.texts[hero], undefined); assert.equal(c.tv(hero).ar, 'عنوان عربي محفوظ');
  h.messages.length = 0; c.online = () => true; c.ready = () => true;
  let resolveSave; c.pushContent = () => new Promise(resolve => { resolveSave = resolve; });
  const pending = c.saveSec(0);
  assert.equal(h.messages.length, 0); assert.equal(c.DB.texts[hero].ar, 'عنوان عربي محفوظ');
  resolveSave(true); await pending;
  assert.equal(c.DB.pageTextDrafts[hero], undefined); assert.equal(h.messages.at(-1), 'تم الحفظ بنجاح');
});

test('a failed server save keeps the draft and never reports success', async () => {
  const h = saveHarness(), c = h.context;
  c.online = () => true; c.ready = () => true; c.pushContent = async () => false;
  await c.saveSec(0);
  assert.equal(c.DB.pageTextDrafts[hero].ar, 'عنوان عربي محفوظ');
  assert.equal(h.messages.includes('تم الحفظ بنجاح'), false);
});

test('page-content writes complete in order, even after a failure', async () => {
  const start = dashboard.indexOf('let contentWrites = Promise.resolve();');
  const end = dashboard.indexOf('const mapOrder = ', start);
  let revision = 1; const requests = [], pending = [];
  const c = { contentDoc: () => ({ revision }), ready: () => true, setConn() {}, toast() {}, api: (_method, _path, doc) => { requests.push(doc.revision); return new Promise((resolve, reject) => pending.push({ resolve, reject })); } };
  vm.createContext(c); vm.runInContext(dashboard.slice(start, end) + '\ncontentRevision = "r0"; this.pushContent = pushContent;', c);
  const first = c.pushContent(); revision = 2; const second = c.pushContent();
  await Promise.resolve(); assert.deepEqual(requests, [1]);
  pending[0].reject(new Error('offline')); assert.equal(await first, false);
  await Promise.resolve(); await Promise.resolve(); assert.deepEqual(requests, [1, 2]);
  pending[1].resolve({ revision: 'r1' }); assert.equal(await second, true);
});

test('existing local edits survive a different server value without replacing it', async () => {
  const h = saveHarness(), c = h.context;
  c.DB.texts[hero] = { ar: 'تعديل سابق', en: 'Previous edit' }; delete c.DB.pageTextDrafts;
  const initialize = dashboard.match(/^if \(!DB\.pageTextDrafts .*$/m)[0]; vm.runInContext(initialize, c);
  const serverText = { ar: 'عنوان الخادم', en: 'Server title' };
  c.api = async (_method, path) => path === '/api/auth/me' ? { user: { role: 'super' } } : path === '/api/admin/content' ? { content: { texts: { [hero]: serverText } } } : { items: [] };
  await c.pull();
  assert.equal(c.DB.texts[hero].ar, 'عنوان الخادم'); assert.equal(c.tv(hero).ar, 'تعديل سابق');
  assert.equal(c.DB.pageTextConflicts[hero], true);
  c.confirm = () => false; c.ready = () => true; c.pushContent = async () => { throw new Error('conflicting draft must not be sent'); };
  await c.saveSec(0); assert.equal(c.DB.texts[hero].ar, 'عنوان الخادم');
  c.api = async (_method, path) => path === '/api/auth/me' ? { user: { role: 'super' } } : path === '/api/admin/content' ? { content: { texts: { [hero]: c.DB.pageTextDrafts[hero] } } } : { items: [] };
  await c.pull(); assert.equal(c.DB.pageTextDrafts[hero], undefined); assert.equal(c.tv(hero).ar, 'تعديل سابق');
});

test('a non-conflicting local draft syncs only after the backend confirms it', async () => {
  const { context: c } = saveHarness(); await c.saveSec(0);
  c.can = perm => perm === 'content'; c.api = async (_method, path) => path === '/api/auth/me' ? { user: { role: 'super' } } : path === '/api/admin/content' ? { content: { texts: {} }, revision: 'r1' } : { items: [] };
  let published; c.pushContent = async () => { published = c.DB.texts[hero]; return true; };
  await c.pull(); assert.equal(published.ar, 'عنوان عربي محفوظ'); assert.equal(c.DB.pageTextDrafts[hero], undefined);
});

test('sync reports failure and keeps the draft when the server does not supply a revision', async () => {
  const { context: c } = saveHarness(); await c.saveSec(0);
  c.can = perm => perm === 'content'; c.api = async (_method, path) => path === '/api/auth/me' ? { user: { role: 'super' } } : path === '/api/admin/content' ? { content: { texts: {} } } : { items: [] };
  await assert.rejects(c.pull(), /لم تُزامن/);
  assert.equal(c.DB.pageTextDrafts[hero].ar, 'عنوان عربي محفوظ');
});

test('numeric and settings drafts survive failed saves and sync against unchanged server values', async () => {
  const { context: c } = saveHarness(true); c.DB.nums = { 'home:0': '3' }; c.DB.settings = { email: 'old@example.test' };
  c.DB.serverNumSnapshot = { ...c.DB.nums }; c.DB.serverSettingsSnapshot = { ...c.DB.settings };
  await c.saveSec(0);
  assert.equal(c.DB.nums['home:0'], '3'); assert.equal(c.DB.settings.email, 'old@example.test');
  assert.equal(c.DB.pageValueDrafts['n:home:0'].value, '7'); assert.equal(c.DB.pageValueDrafts['s:email'].value, 'new@example.test');
  c.can = perm => ['content', 'settings'].includes(perm);
  c.api = async (_method, path) => path === '/api/auth/me' ? { user: { role: 'super' } } : path === '/api/admin/content' ? { content: { texts: {}, nums: { 'home:0': '3' }, settings: { email: 'old@example.test' } }, revision: 'r1' } : { items: [] };
  let published; c.pushContent = async () => { published = JSON.parse(JSON.stringify({ nums: c.DB.nums, settings: c.DB.settings })); return true; };
  await c.pull(); assert.equal(published.nums['home:0'], '7'); assert.equal(published.settings.email, 'new@example.test');
  assert.equal(Object.keys(c.DB.pageValueDrafts).length, 0);
});

test('settings edits are not reported as saved without settings permission', async () => {
  const { context: c, messages } = saveHarness(true); c.DB.settings = { email: 'old@example.test' }; c.online = () => true; c.ready = () => true;
  c.pushContent = async () => { throw new Error('must not send an unauthorized settings edit'); };
  await c.saveSec(0); assert.match(messages.at(-1), /صلاحية/); assert.equal(c.DB.settings.email, 'old@example.test');
});

test('a numeric draft never replaces a newer server value without confirmation', async () => {
  const { context: c } = saveHarness(true); c.DB.nums = { 'home:0': '3' }; c.DB.settings = { email: 'old@example.test' };
  c.DB.serverNumSnapshot = { ...c.DB.nums }; c.DB.serverSettingsSnapshot = { ...c.DB.settings }; await c.saveSec(0);
  c.can = () => true; c.api = async (_method, path) => path === '/api/auth/me' ? { user: { role: 'super' } } : path === '/api/admin/content' ? { content: { texts: {}, nums: { 'home:0': '9' }, settings: { email: 'new@example.test' } }, revision: 'r1' } : { items: [] };
  c.pushContent = async () => { assert.equal(c.DB.nums['home:0'], '9'); return true; };
  await c.pull(); assert.equal(c.DB.nums['home:0'], '9'); assert.equal(c.DB.pageValueConflicts['n:home:0'], true);
  c.confirm = () => false; c.online = () => true; await c.saveSec(0); assert.equal(c.DB.nums['home:0'], '9');
});

test('public content explicitly represents empty lists', () => {
  const content = buildContent({ departments: [], faq: [] }, [], []);
  for (const key of ['projects', 'products', 'services', 'departments', 'faq']) assert.deepEqual(content[key], [], key);
});

test('confirmed hero content is rendered in Arabic and English', () => {
  const content = buildContent({ texts: { [hero]: { ar: 'عنوان عربي محفوظ', en: 'Edited title' } } }, [], []);
  const text = { nodeType: 3, data: hero, parentElement: { tagName: 'H1' } };
  const ctx = { window: { __I18N: { ...content.i18n }, SAINTRA_CONTENT: content }, document: { documentElement: { lang: 'ar' } }, projectText: s => s };
  const start = site.indexOf('  const D = window.__I18N || {}, root = document.documentElement');
  const end = site.indexOf('  function initials() {', start);
  vm.createContext(ctx);
  vm.runInContext(site.slice(start, end) + '\nthis.applyText = doText; this.restore = () => { orig.forEach((v, n) => { n.data = v; }); orig.clear(); };', ctx);
  ctx.applyText(text); assert.equal(text.data, 'عنوان عربي محفوظ');
  ctx.restore(); ctx.document.documentElement.lang = 'en'; ctx.applyText(text); assert.equal(text.data, 'Edited title');
});
