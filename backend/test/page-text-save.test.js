import { FUNCTIONAL_MESSAGE_KEYS } from '../src/functional-messages.js';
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
    FUNCTIONAL_MESSAGE_KEYS, DB: { texts: {}, pageTextDrafts: {}, pageTextBases: {}, pageTextConflicts: {}, applicationDrafts: [], applications: [], nums: {}, settings: {}, projects: [], services: [] },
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
  const end = dashboard.indexOf('async function pull()', start);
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
  const text = { nodeType: 3, data: hero, parentElement: { tagName: 'H1', closest: () => null } };
  const ctx = { window: { __I18N: { ...content.i18n }, SAINTRA_CONTENT: content }, document: { documentElement: { lang: 'ar' } }, projectText: s => s };
  const start = site.indexOf('  const D = window.__I18N || {}, root = document.documentElement');
  const end = site.indexOf('  function initials() {', start);
  vm.createContext(ctx);
  vm.runInContext(site.slice(start, end) + '\nthis.applyText = doText; this.restore = () => { orig.forEach((v, n) => { n.data = v; }); orig.clear(); };', ctx);
  ctx.applyText(text); assert.equal(text.data, 'عنوان عربي محفوظ');
  ctx.restore(); ctx.document.documentElement.lang = 'en'; ctx.applyText(text); assert.equal(text.data, 'Edited title');
});

test('company vision is edited on About and keeps its bilingual content keys', () => {
  const seed = JSON.parse(dashboard.match(/^const SEED = (.*);$/m)[1]);
  const key = 'أسّسنا ساينترا عام 2026 بقناعة واضحة: أن سوريا قادرة على صناعة برمجياتها بأيدي أبنائها، وتقديمها للعالم بجودة تنافس.';
  const home = seed.tabs.find(t => t.id === 'home'), about = seed.tabs.find(t => t.id === 'about');
  assert.ok(!home.sections.some(s => s.fields.some(f => f.k === key)));
  const section = about.sections.find(s => s.fields.some(f => f.k === key)); assert.ok(section);
  for (const removed of ['فاضل كنجو', 'رئيس مجلس الإدارة', 'المنصب']) assert.ok(!section.fields.some(f => f.k === removed));
  assert.match(site, /about\(p\)\s*\{[\s\S]*?<section class="sec" id="chair"/);
  assert.doesNotMatch(site, /<div class="sig">|<span>المنصب<\/span>/);
  const content = buildContent({ texts: { [key]: { ar: 'رؤية محفوظة', en: 'Saved vision' } } }, [], []);
  const text = { nodeType: 3, data: key, parentElement: { tagName: 'P', closest: () => null } };
  const ctx = { window: { __I18N: { ...content.i18n }, SAINTRA_CONTENT: content }, document: { documentElement: { lang: 'ar' } }, projectText: s => s };
  const start = site.indexOf('  const D = window.__I18N || {}, root = document.documentElement');
  const end = site.indexOf('  function initials() {', start);
  vm.createContext(ctx);
  vm.runInContext(site.slice(start, end) + '\nthis.applyText = doText; this.restore = () => { orig.forEach((v, n) => { n.data = v; }); orig.clear(); };', ctx);
  ctx.applyText(text); assert.equal(text.data, 'رؤية محفوظة');
  ctx.restore(); ctx.document.documentElement.lang = 'en'; ctx.applyText(text); assert.equal(text.data, 'Saved vision');
});

test('contact CTA content has independent defaults and bilingual saved values', () => {
  const key = 'home:contact-cta:button';
  const content = buildContent({ texts: { [key]: { ar: 'ابدأ مشروعك', en: 'Custom CTA' } } }, [], []);
  assert.equal(content.i18n[key], 'Custom CTA'); assert.notEqual(content.i18n['ابدأ مشروعك'], 'Custom CTA');
  const el = { dataset: { contentKey: key }, textContent: '' }, root = { lang: 'ar' };
  const context = { window: { SAINTRA_CONTENT: content }, document: { querySelectorAll: () => [el] }, isEN: () => root.lang === 'en' };
  const start = site.indexOf('  const keyedDefaults = '), end = site.indexOf('  function apply() {', start);
  vm.createContext(context); vm.runInContext(site.slice(start, end) + '\nthis.applyKeyed = applyKeyed;', context);
  context.applyKeyed(); assert.equal(el.textContent, 'ابدأ مشروعك'); root.lang = 'en'; context.applyKeyed(); assert.equal(el.textContent, 'Custom CTA');
  context.window.SAINTRA_CONTENT = {}; context.applyKeyed(); assert.equal(el.textContent, 'Start Your Project');
});

test('contact editor retains existing keys and the public form is unique', () => {
  const seed = JSON.parse(dashboard.match(/^const SEED = (.*);$/m)[1]);
  const contact = seed.tabs.find(t => t.id === 'contact'); assert.ok(contact);
  assert.ok(contact.sections.some(s => s.fields.some(f => f.k === 'ملف مرفق (اختياري)')));
  assert.ok(!seed.tabs.find(t => t.id === 'home').sections.some(s => s.fields.some(f => f.k === 'ملف مرفق (اختياري)')));
  const home = seed.tabs.find(t => t.id === 'home'); assert.equal(home.sections.flatMap(s => s.fields).filter(f => f.k.startsWith('home:contact-cta:')).length, 3);
  assert.equal((site.match(/id="form"/g) || []).length, 1); assert.match(site, /<main id="contactPage" hidden>[\s\S]*id="fFile"[\s\S]*<\/main>/);
});


test('contact form preserves failed inputs and shows a temporary localized success toast', async () => {
  const start = site.indexOf('/* نموذج التواصل:'), end = site.indexOf('/* لوحة البحث */', start);
  const elements = {}, events = {}, calls = []; let resets = 0, timeout, response = { ok: false, data: { error: 'failed' } };
  for (const id of ['fFile','fFileName','fFileX','fMsgOut','fSend','fName','fEmail','fPhone','fCC','fMsg','fSvc','fWebsite','eName','eEmail','ePhone','eMsg','eFile','form','contactToast','contactToastText','contactToastClose']) {
    elements[id] = { value: '', textContent: '', hidden: id === 'contactToast', files: [], addEventListener(type, cb) { events[id + ':' + type] = cb; }, setAttribute(k,v) { this[k] = v; }, focus() {} };
  }
  elements.form.reset = () => { resets++; elements.fFile.files = []; elements.fMsg.value = ''; };
  elements.fName.value = 'Test User'; elements.fEmail.value = 'test@example.com'; elements.fPhone.value = '944123456'; elements.fCC.value = '+963';
  const context = { window: {}, CODE_I18N: {}, $: id => elements[id], API: () => 'http://example.test', syncContactServiceClear() {}, clearTimeout() {}, setTimeout: fn => { timeout = fn; return 1; }, FormData: class { append() {} }, fetch: async (...args) => { calls.push(args); return { ok: response.ok, json: async () => response.data }; } };
  vm.runInNewContext(site.slice(start, end), context);
  elements.fMsg.value = '  '; await events['form:submit']({ preventDefault() {} }); assert.equal(calls.length, 0); assert.ok(elements.eMsg.textContent);
  elements.fMsg.value = 'x'; elements.fFile.files = [{ name: 'test.pdf', size: 10 }];
  await events['form:submit']({ preventDefault() {} }); assert.equal(resets, 0); assert.equal(elements.fMsg.value, 'x'); assert.equal(elements.fFile.files.length, 1); assert.equal(elements.contactToast.hidden, true);
  response = { ok: true, data: {} }; await events['form:submit']({ preventDefault() {} }); assert.equal(resets, 0); assert.equal(elements.fFile.files.length, 1);
  const helper = 'اختر ملفًا: وورد، PDF، إكسل، باوربوينت أو صورة، حتى 10 ميغابايت'; context.window.SAINTRA_CONTENT = { ar: { [helper]: 'نص مساعد محفوظ' } };
  response = { ok: true, data: { ok: true } }; await events['form:submit']({ preventDefault() {} }); assert.equal(resets, 1); assert.equal(elements.fFile.files.length, 0); assert.equal(elements.fMsgOut.textContent, ''); assert.equal(elements.contactToast.hidden, false); assert.equal(elements.fFileName.textContent, 'نص مساعد محفوظ');
  assert.equal(elements.contactToastText.textContent, 'تم إرسال رسالتك بنجاح');
  context.window.__isEN = () => true; context.window.__tx = () => 'edited content'; context.window.__contactToastLanguage();
  assert.equal(elements.contactToastText.textContent, 'Message sent successfully'); assert.equal(elements.contactToastClose['aria-label'], 'Dismiss notification');
  events['contactToastClose:click'](); assert.equal(elements.contactToast.hidden, true); assert.equal(elements.contactToastText.textContent, '');
  elements.fMsg.value = 'x'; await events['form:submit']({ preventDefault() {} }); assert.equal(elements.contactToast.hidden, false); timeout(); assert.equal(elements.contactToast.hidden, true);
  assert.match(site, /\.contactToast\{[^}]*inset-inline-end:20px/); assert.match(site, /id="contactToastClose"/);
});

test('project links use their direct project routes', () => {
  assert.match(site, /href="\/projects">استكشف منتجاتنا<\/a>/);
  const pages = JSON.parse(site.match(/window\.__PGDATA=(\{.*\});<\/script>/)[1]);
  assert.equal(pages.pages.find(p => p.id === 'enterprise').cta2[1], '/projects/aman');
});


test('contact dashboard groups editable content and excludes functional messages', () => {
  const seed = JSON.parse(dashboard.match(/^const SEED = (.*);$/m)[1]);
  const contact = seed.tabs.find(t => t.id === 'contact');
  assert.deepEqual(contact.sections.map(s => s.title), ['مقدمة الصفحة','نموذج التواصل: التسميات','نموذج التواصل: النصوص التوضيحية','نموذج التواصل: نص الزر']);
  const fields = seed.tabs.flatMap(t => t.sections.flatMap(sec => sec.fields.map(f => f.k)));
  for (const key of ['جارٍ الإرسال…','وصلت رسالتك. سنرد عليك على بريدك الإلكتروني قريبًا.','يرجى كتابة الاسم','اكتب اسمك الكامل.']) assert.ok(!fields.includes(key));
  assert.ok(fields.includes('الاسم الكامل')); assert.ok(fields.includes('إرسال'));
  const helpers = contact.sections.find(x => x.title === 'نموذج التواصل: النصوص التوضيحية').fields.map(x => x.k); assert.ok(helpers.some(k => k.startsWith('اختر ملفًا:')));
  assert.ok(!contact.sections.flatMap(x => x.fields).some(x => ['منتج من منتجات ساينترا', 'شراكة أو استثمار'].includes(x.k)));
});

test('contact introduction remains outside the existing animated form card', () => {
  const main = site.match(/<main id="contactPage" hidden>([\s\S]*?)<\/main>/)[1];
  assert.match(main, /class="contact-intro"[\s\S]*?<h1>[\s\S]*?<\/div>[\s\S]*?class="final"[\s\S]*?id="contactCv"[\s\S]*?<form class="form"/);
  assert.match(site, /#contactPage \.final\{max-width:880px/);
});

test('reply status icons distinguish actual outcomes and localize tooltips', () => {
  const start = dashboard.indexOf('const TK = {'), end = dashboard.indexOf('const SVG = {', start);
  const ctx = { esc: x => x, tr: x => 'EN:' + x };
  vm.runInNewContext(dashboard.slice(start,end) + '\nthis.mailStatusIcon = mailStatusIcon;', ctx);
  const cases = [['sent','ok','لا يؤكد'],['failed','bad','فشل'],['not_configured','bad','غير مضبوط'],['uncertain','warn','غير مؤكدة'],['pending','','جارٍ']];
  for (const [state, color, label] of cases) { const icon = ctx.mailStatusIcon(state); assert.match(icon, /role="img"/); assert.ok(icon.includes('EN:')); assert.ok(icon.includes(label)); if (color) assert.ok(icon.includes('class="tk ' + color + '"')); }
  assert.match(ctx.mailStatusIcon('failed'), /<circle/); assert.match(ctx.mailStatusIcon('failed'), /M8 4\.5v4/);
  assert.match(ctx.mailStatusIcon('uncertain'), /<circle/); assert.match(ctx.mailStatusIcon('uncertain'), /M6\.5 6/);
  assert.match(ctx.mailStatusIcon('pending'), /M8 5v3\.2/);
  assert.equal(ctx.mailStatusIcon('unknown'), '');
});

test('functional form messages use code translations rather than stored overrides', () => {
  const key = 'يرجى كتابة الاسم';
  const content = buildContent({ texts: { [key]: { ar: 'تعديل مخزن', en: 'Edited message' } } }, [], []);
  const text = { nodeType: 3, data: key, parentElement: { tagName: 'SPAN', closest: selector => selector === '#form .err,#form .fmsg' } };
  const ctx = { window: { __I18N: { ...content.i18n }, SAINTRA_CONTENT: content }, CODE_I18N: { [key]: 'Enter your name' }, document: { documentElement: { lang: 'ar' } }, projectText: s => s };
  const start = site.indexOf('  const D = window.__I18N || {}, root = document.documentElement');
  const end = site.indexOf('  function initials() {', start);
  vm.createContext(ctx); vm.runInContext(site.slice(start, end) + '\nthis.applyText = doText;', ctx);
  ctx.applyText(text); assert.equal(text.data, key);
  ctx.document.documentElement.lang = 'en'; ctx.applyText(text); assert.equal(text.data, 'Enter your name');
});


test('functional message catalog covers all page editors without blocking editable fields', () => {
  const match = dashboard.match(/const FUNCTIONAL_MESSAGE_KEYS = new Set\((\[.*?\])\);/); assert.ok(match);
  assert.deepEqual(new Set(JSON.parse(match[1])), FUNCTIONAL_MESSAGE_KEYS);
  const seed = JSON.parse(dashboard.match(/^const SEED = (.*);$/m)[1]);
  for (const tab of seed.tabs) for (const section of tab.sections) for (const field of section.fields) assert.equal(FUNCTIONAL_MESSAGE_KEYS.has(field.k), false, tab.id + ': ' + field.k);
  for (const k of ['يرجى كتابة الاسم','اكتب رقم هاتف صحيحًا.','تم الحفظ بنجاح','صيغة JSON غير صالحة','حُفظ الرد وقبله خادم البريد للإرسال']) assert.equal(FUNCTIONAL_MESSAGE_KEYS.has(k), true, k);
});

test('legacy functional drafts remain local through server pull', async () => {
  const { context: c } = saveHarness(), key = 'يرجى كتابة الاسم', draft = { ar: 'مسودة قديمة', en: 'Legacy draft' };
  c.DB.pageTextDrafts[key] = draft; c.DB.pageTextBases[key] = null;
  c.api = async (_method, path) => path === '/api/auth/me' ? { user: { role: 'super' } } : path === '/api/admin/content' ? { content: { texts: {} }, revision: 'r1' } : { items: [] };
  c.can = () => true; c.pushContent = async () => { throw new Error('functional draft must not be sent'); };
  await c.pull(); assert.equal(c.DB.pageTextDrafts[key].ar, 'مسودة قديمة'); assert.equal(c.DB.pageTextBases[key], null); assert.equal(c.DB.pageTextConflicts[key], undefined);
});

test('dashboard export excludes functional overrides and keeps ordinary content', () => {
  const start = dashboard.indexOf('function buildContent() {'), end = dashboard.indexOf('async function download(', start);
  const key = 'تم الحفظ بنجاح', title = 'عنوان عادي';
  const c = { FUNCTIONAL_MESSAGE_KEYS, en: () => '', DB: { texts: { [key]: { ar: 'رسالة', en: 'Message' }, [title]: { ar: 'عنوان', en: 'Title' } }, projects: [], services: [], departments: [], faq: [], settings: {}, nums: {} } };
  vm.createContext(c); vm.runInContext(dashboard.slice(start,end) + '\nthis.exportContent = buildContent;', c);
  const result = c.exportContent(); assert.equal(result.ar[key], undefined); assert.equal(result.i18n[key], undefined); assert.equal(result.i18n[title], 'Title');
});


test('functional literals in public, dashboard, and backend message paths are catalogued', () => {
  const sources = [site, dashboard, ...['app.js','validate.js','files.js'].map(name => readFileSync(join(root, 'backend', 'src', name), 'utf8'))];
  for (const source of sources) {
    const patterns = [/(?:toast|confirm|alert|T|Error|HttpError)\(\s*(?:tr\(\s*)?(?:\d+\s*,\s*)?(['"])((?:\\.|(?!\1)[^\\])*)\1/g, /\berror:\s*(['"])((?:\\.|(?!\1)[^\\])*)\1/g];
    for (const pattern of patterns) for (const match of source.matchAll(pattern)) {
      const message = match[2]; if (!/[\u0600-\u06ff]/.test(message) || message.trim() !== message) continue;
      assert.equal(FUNCTIONAL_MESSAGE_KEYS.has(message), true, message);
    }
  }
});


test('contact service options follow the published service list and bilingual names', () => {
  const codeStart = site.indexOf('if (Array.isArray(CONTENT.services))'), codeEnd = site.indexOf('if (PGD && Array.isArray(CONTENT.faq))', codeStart);
  const serviceLine = site.slice(codeStart, site.indexOf('\n', codeStart));
  const start = site.indexOf("const serviceSelect = $('fSvc');"), end = site.indexOf('/* شبكة الاختبارات', start);
  function render(rows) {
    const content = buildContent({}, [], rows), children = [], events = {}, select = { value: '', replaceChildren: (...els) => { children.splice(0, children.length, ...els); }, append: el => children.push(el), querySelectorAll: () => children.filter(x => x.dataset.serviceOption !== undefined), addEventListener: (type, cb) => { events.select = cb; } }, clear = { hidden: true, addEventListener: (type, cb) => { events.clear = cb; } };
    const c = { CONTENT: content, SVC: [['قديم','وصف','icon']], SERVICE_DEFAULTS: [['قديم','وصف','icon']], window: { __I18N: content.i18n }, document: { createElement: () => ({ value: '', textContent: '', dataset: {} }) }, $: id => id === 'fSvc' ? select : clear };
    vm.createContext(c); vm.runInContext(serviceLine + '\n' + site.slice(start,end) + '\nthis.labels = updateContactServiceLabels;', c); return { c, children, select, clear, events };
  }
  const initial = render([{ name: 'خدمة أولى', name_en: 'First service' }, { name: 'خدمة ثانية', name_en: 'Second service' }]);
  assert.deepEqual(initial.children.map(x => x.value), ['', 'خدمة أولى', 'خدمة ثانية']); assert.equal(initial.children[0].disabled, true); assert.equal(initial.children[0].defaultSelected, true);
  initial.select.value = 'خدمة أولى'; initial.events.select(); assert.equal(initial.clear.hidden, false); initial.events.clear(); assert.equal(initial.select.value, ''); assert.equal(initial.clear.hidden, true);
  initial.c.labels(true); assert.equal(initial.clear.textContent, 'Clear selection'); assert.deepEqual(initial.children.slice(1).map(x => x.textContent), ['First service', 'Second service']);
  assert.deepEqual(initial.children.slice(1).map(x => x.value), ['خدمة أولى', 'خدمة ثانية']);
  initial.c.labels(false); assert.deepEqual(initial.children.slice(1).map(x => x.textContent), ['خدمة أولى', 'خدمة ثانية']);
  const edited = render([{ name: 'خدمة معدلة', name_en: 'Edited service' }, { name: '<img onerror=x>', name_en: 'Added service' }]);
  assert.deepEqual(edited.children.slice(1).map(x => x.textContent), ['خدمة معدلة', '<img onerror=x>']); edited.c.labels(true); assert.equal(edited.children[2].textContent, 'Added service');
  assert.equal(render([]).children.length, 1); assert.ok(!initial.children.some(x => ['منتج من منتجات ساينترا', 'شراكة أو استثمار'].includes(x.value)));
  assert.match(site, /const svCards = on => SVC\.slice/);
});

test('last-message previews fetch actual status without marking messages read', async () => {
  const start = dashboard.indexOf('async function withLastMailStatuses('), end = dashboard.indexOf('/* مصدر البيانات:', start), calls = [];
  const c = { online: () => true, liveOn: () => false, api: async (_method, path) => { calls.push(path); if (path.includes('/broken?')) throw new Error('offline'); const state = path.includes('/sent?') ? 'sent' : 'uncertain'; return { messages: [{ sender: 'client' }, { sender: 'team', mail_status: state }] }; } };
  vm.createContext(c); vm.runInContext(dashboard.slice(start,end) + '\nthis.hydrate = withLastMailStatuses;', c);
  const result = await c.hydrate([{ id: 'sent', last_from: 'team' }, { id: 'pending', last_from: 'team' }, { id: 'broken', last_from: 'team' }, { id: 'client', last_from: 'client' }]);
  assert.equal(result[0].last_mail_status, 'sent'); assert.equal(result[1].last_mail_status, 'uncertain'); assert.equal(result[2].last_mail_status, undefined); assert.equal(result[3].last_mail_status, undefined);
  assert.equal(calls.length, 3); assert.ok(calls.every(path => path.endsWith('?peek=1')));
});

test('conversation previews render the last message actual status icon', () => {
  const iconStart = dashboard.indexOf('const TK = {'), iconEnd = dashboard.indexOf('const SVG = {', iconStart), listStart = dashboard.indexOf('function drawList() {'), listEnd = dashboard.indexOf('async function openThread(', listStart);
  const nodes = { mf: {}, ml: {} }, c = { tr: x => x, esc: x => String(x), $: id => nodes[id], avBg: () => '', initial: () => 'A', listTime: () => '', online: () => true, liveOn: () => false,
    MSG: { counts: { all: 3, unread: 0, starred: 0 }, filter: 'all', q: '', cur: null, threads: [{ id: 'sent', name: 'A', email: 'a', last_from: 'team', last_mail_status: 'sent' }, { id: 'uncertain', name: 'B', email: 'b', last_from: 'team', last_mail_status: 'uncertain' }, { id: 'unknown', name: 'C', email: 'c', last_from: 'team' }] } };
  vm.createContext(c); vm.runInContext(dashboard.slice(iconStart,iconEnd) + '\n' + dashboard.slice(listStart,listEnd) + '\nthis.render = drawList;', c); c.render();
  const html = nodes.ml.innerHTML; assert.match(html, /data-t="sent"[\s\S]*?class="tk ok"/); assert.match(html, /data-t="uncertain"[\s\S]*?class="tk warn"/); assert.doesNotMatch(html.slice(html.indexOf('data-t="unknown"')), /class="tk /);
});
