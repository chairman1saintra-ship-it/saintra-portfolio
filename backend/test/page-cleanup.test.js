import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import vm from 'node:vm';
import { openDb, migrate } from '../src/db.js';
import { createApp, bootstrap } from '../src/app.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const site = readFileSync(join(root, 'index.html'), 'utf8');
const dashboard = readFileSync(join(root, 'dashboard/index.html'), 'utf8');
const registration = readFileSync(join(root, 'registration.js'), 'utf8');

test('legacy FAQs are displayed in their approved pages without changing stored groups', () => {
  const start = site.indexOf('function placeLegacyFaq('), end = site.indexOf('placeLegacyFaq(window.__PGDATA.pages', start);
  assert.ok(start >= 0 && end > start);
  const context = {}; vm.createContext(context);
  vm.runInContext(site.slice(start, end) + '\nthis.place = placeLegacyFaq;', context);
  const original = 'هل تقدّمون عرضًا تجريبيًا للمنتجات؟';
  const pages = [
    { id: 'services', faq: [['Existing', 'Answer']] }, { id: 'enterprise', faq: [] },
    { id: 'faq', groups: [['عن الشركة', [['Who?', 'About']]], ['عن المشاريع', [['Edited question', 'Edited answer'], [original, 'Demo answer']]], ['عن الاستثمار والشراكة', [['Invest?', 'Investment answer']]]] }
  ];
  pages[2].groups[1][1][1][1] = 'نعم، للمنتجات المتاحة.';
  const before = JSON.stringify(pages[2]), i18n = { [original]: 'Do you offer product demos?', 'نعم، للمنتجات المتاحة.': 'Yes, for available products.' };
  context.place(pages, i18n);
  assert.equal(JSON.stringify(pages[2]), before);
  assert.deepEqual(pages[0].faq.map(q => q[0]), ['Existing', 'Edited question', 'هل تقدّمون عرضًا تجريبيًا للمشاريع؟']);
  assert.equal(i18n['هل تقدّمون عرضًا تجريبيًا للمشاريع؟'], 'Do you offer project demos?');
  assert.equal(pages[0].faq[2][1], 'نعم، للمشاريع المتاحة.');
  assert.equal(i18n['نعم، للمشاريع المتاحة.'], 'Yes, for available projects.');
  assert.equal(pages[0].faq[1][1], 'Edited answer'); assert.equal(pages[1].faq[0][0], 'Invest?');
});

test('removed page links, home technology strip and footer hours are absent', () => {
  assert.doesNotMatch(site, /href="\/(?:tech|careers|faq)"/);
  assert.doesNotMatch(site, /id="(?:marq|chips|ftHours)"/);
  assert.match(site, /id="footerFaq" hidden><a href="#page-faq"/);
  assert.match(site, /return hero\(\{ \.\.\.p, cta2: null \}, togCard\(p\.card\)\)/);
  assert.match(site, /svPg = 1; return hero\(p, rowsCard\(p\.card\)\) \+ personas/);
  assert.match(site, /id="about-cta"[^`]*class="final"><canvas id="aboutFinalCv"><\/canvas><h2>\$\{esc\(p\.end\[0\]\)\}<\/h2><p>\$\{esc\(p\.end\[1\]\)\}<\/p><a class="btn pri" href="\/contact"/);
  assert.match(site, /if \(id === 'about'\) initFinalCanvas\(document\.getElementById\('aboutFinalCv'\)\)/);
  assert.match(dashboard, /PAGE_TABS = SEED\.tabs\.filter\(t => !\['tech', 'careers', 'faq'\]\.includes\(t\.id\)\)/);
  assert.doesNotMatch(dashboard, /applications: \{ title:/);
  assert.match(site, /<script src="registration\.js\?v=2"><\/script>/);
  assert.match(site, /\.footer-wa svg\{[^}]*color:#25D366/);
  const pageDataLine = site.split('\n').find(line => line.startsWith('<script>window.__PGDATA='));
  const pageData = JSON.parse(pageDataLine.slice('<script>window.__PGDATA='.length).replace(/;<\/script>\s*$/, ''));
  assert.ok(!JSON.stringify(pageData.pages.find(page => page.id === 'privacy')).includes('البيانات التي ترسلها في طلب التوظيف.'));
});

test('dashboard editors hide removed controls, retain shared settings and do not mutate source content', () => {
  const line = dashboard.split('\n').find(x => x.startsWith('const SEED = '));
  const seed = JSON.parse(line.slice('const SEED = '.length).replace(/;\s*$/, ''));
  const start = dashboard.indexOf('function visiblePageSections('), end = dashboard.indexOf('function pageView(', start);
  const context = {}; vm.createContext(context); vm.runInContext(dashboard.slice(start, end) + '\nthis.visible = visiblePageSections;', context);
  const all = id => { const t = seed.tabs.find(x => x.id === id); const snapshot = JSON.stringify(t); const sections = context.visible(t, id); assert.equal(JSON.stringify(t), snapshot); return sections.flatMap(sec => Array.from(sec.fields, f => f.k)); };
  const footer = all('footer'), home = all('home'), about = all('about'), general = all('general'), services = all('services'), enterprise = all('enterprise');
  for (const key of ['hours', 'phone', 'email', 'facebook', 'linkedin', 'instagram', 'التقنيات', 'انضم إلينا', 'سوريا']) assert.ok(!footer.includes(key), key);
  assert.ok(footer.includes('الأسئلة الشائعة')); assert.ok(!home.includes('التقنيات')); assert.ok(home.includes('معايير العمل')); assert.ok(home.includes('سوريا'));
  assert.ok(!about.includes('انضم إلى فريقنا')); assert.ok(about.includes('هل تريد أن تعمل معنا؟')); assert.ok(about.includes('ابدأ مشروعك'));
  assert.ok(!enterprise.includes('تعرّف على «أمان»')); assert.ok(enterprise.includes('اطلب اجتماعًا'));
  for (const text of ['الأسئلة الشائعة · ساينترا', 'التقنيات · ساينترا', 'انضم إلينا · ساينترا']) assert.ok(!general.includes(text));
  assert.ok(!services.includes('قو')); assert.ok(enterprise.includes('قو'));
  for (const id of ['home', 'enterprise', 'about', 'footer']) { const keys = all(id); assert.equal(new Set(keys).size, keys.length, id); }
  assert.match(dashboard, /\['whatsapp', 'رقم واتساب للتواصل'\]/); assert.match(dashboard, /\['phone', 'رقم الهاتف في التذييل'\]/);
  const company = { window: {} }; vm.runInNewContext(readFileSync(join(root, 'company.js'), 'utf8'), company);
  const legal = context.visible({ sections: company.window.CompanyInfo.sections }, 'legal').flatMap(sec => Array.from(sec.fields, f => f.k));
  assert.ok(legal.includes('legal:whatsapp')); assert.ok(legal.includes('certificateImage')); assert.ok(!legal.includes('phone')); assert.ok(!legal.includes('whatsapp'));
  const nav = dashboard.slice(dashboard.indexOf('const NAV = ['), dashboard.indexOf('const dashboardPath', dashboard.indexOf('const NAV = [')));
  assert.doesNotMatch(nav, /\['applications'/); assert.doesNotMatch(dashboard, /m\[2\] === 'applications'/);
  assert.ok(!all('privacy').includes('البيانات التي ترسلها في طلب التوظيف.'));
});

test('dashboard keeps only rendered FAQs editable and previews legacy demo wording without changing records', () => {
  const start = dashboard.indexOf('const faqPage ='), end = dashboard.indexOf('const COLS =', start);
  const context = { DICT: {} }; vm.createContext(context);
  vm.runInContext(dashboard.slice(start, end) + '\nthis.visible = publicFaq; this.preview = faqForEditor;', context);
  const original = { page: 'faq', group: 'عن المشاريع', q: 'هل تقدّمون عرضًا تجريبيًا للمنتجات؟', q_en: 'Do you offer product demos?', a: 'نعم، للمنتجات المتاحة.', a_en: 'Yes, for available products.' };
  const before = JSON.stringify(original), preview = context.preview(original);
  assert.equal(context.visible(original), true); assert.equal(context.visible({ page: 'services' }), true); assert.equal(context.visible({ page: 'enterprise' }), true);
  assert.equal(context.visible({ page: 'faq', group: 'عن الشركة' }), false); assert.equal(context.visible({ page: 'tech' }), false);
  assert.equal(preview.page, 'services');
  assert.equal(preview.q, 'هل تقدّمون عرضًا تجريبيًا للمشاريع؟'); assert.equal(preview.q_en, 'Do you offer project demos?');
  assert.equal(preview.a, 'نعم، للمشاريع المتاحة.'); assert.equal(preview.a_en, 'Yes, for available projects.'); assert.equal(JSON.stringify(original), before);
  assert.match(dashboard, /SEED\.PAGES\.filter\(\(\[id\]\) => \['services', 'enterprise'\]\.includes\(id\)\)/);
  assert.doesNotMatch(dashboard, /\{ k: 'group', l:/);
});

test('footer projects use creation date, current localized names and detail links', () => {
  const start = site.indexOf('function drawFooterProjects('), end = site.indexOf('async function refreshFooterProjects()', start);
  assert.ok(start >= 0 && end > start);
  const list = { replaceChildren(...items) { this.children = items; } };
  const node = () => ({ dataset: {}, children: [], append(child) { this.children.push(child); } });
  const document = { documentElement: { lang: 'en' }, createElement: node };
  const context = { document, $: () => list }; vm.createContext(context);
  vm.runInContext('let footerCatalogue;\n' + site.slice(start, end) + '\nthis.draw = drawFooterProjects;', context);
  const projects = Array.from({ length: 7 }, (_, i) => ({ id: String(i), name: 'اسم ' + i, slug: 'slug-' + i, created_at: `2026-01-0${i + 1}T00:00:00Z`, updated_at: i === 0 ? '2030-01-01T00:00:00Z' : '2026-01-01T00:00:00Z' }));
  const content = { projects, i18n: Object.fromEntries(projects.map(p => [p.name, 'English ' + p.id])) };
  context.draw(content);
  assert.deepEqual(list.children.map(li => li.children[0].dataset.footerProject), ['6', '5', '4', '3', '2']);
  assert.equal(list.children[0].children[0].textContent, 'English 6'); assert.equal(list.children[0].children[0].href, '/projects/slug-6');
  content.projects = projects.slice(0, 2); document.documentElement.lang = 'ar'; context.draw(content);
  assert.deepEqual(list.children.map(li => li.children[0].textContent), ['اسم 1', 'اسم 0']);
  content.projects = [{ id: 'old', slug: 'old', name: 'No date' }]; context.draw(content); assert.equal(list.children.length, 0);
});

test('footer refresh reflects additions, edits and deletions and retains results on failure', async () => {
  const start = site.indexOf('let footerCatalogue = CONTENT'), end = site.indexOf("$('footerProjects').addEventListener", start);
  const list = { replaceChildren(...items) { this.children = items; } };
  const node = () => ({ dataset: {}, children: [], append(child) { this.children.push(child); } });
  let content = { projects: [{ id: 'a', name: 'قديم', slug: 'old', created_at: '2025-01-01' }], i18n: {} }, fail = false;
  const context = { CONTENT: null, document: { documentElement: { lang: 'ar' }, createElement: node }, $: () => list, API: () => '', fetch: async () => { if (fail) throw new Error('offline'); return { ok: true, json: async () => content }; } };
  vm.createContext(context); vm.runInContext(site.slice(start, end) + '\nthis.refresh = refreshFooterProjects;', context);
  await context.refresh(); assert.equal(list.children[0].children[0].textContent, 'قديم');
  content = { projects: [{ id: 'a', name: 'معدل', slug: 'edited', created_at: '2025-01-01' }, { id: 'b', name: 'جديد', slug: 'new', created_at: '2026-01-01' }], i18n: {} };
  await context.refresh(); assert.deepEqual(list.children.map(x => x.children[0].textContent), ['جديد', 'معدل']);
  content.projects.shift(); await context.refresh(); assert.deepEqual(list.children.map(x => x.children[0].textContent), ['جديد']);
  fail = true; await context.refresh(); assert.equal(list.children[0].children[0].href, '/projects/new');
});

test('dashboard project CRUD updates newest footer projects through the public API', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'saintra-footer-crud-')), db = openDb(':memory:');
  migrate(db); bootstrap(db, { adminUser: 'admin', adminPass: 'test-password-123', seed: { projects: [], services: [], content: {} } });
  const server = createServer(createApp({ db, config: { jwtSecret: 'x'.repeat(40), uploadDir: dir } }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'test-password-123' }) });
    assert.equal(login.status, 200); const token = (await login.json()).token;
    const api = async (method, path, body) => {
      const response = await fetch(base + path, { method, headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      assert.equal(response.status, 200, method + ' ' + path); return response.json();
    };
    const list = { replaceChildren(...items) { this.children = items; } };
    const node = () => ({ dataset: {}, children: [], append(child) { this.children.push(child); } });
    const start = site.indexOf('function drawFooterProjects('), end = site.indexOf('async function refreshFooterProjects()', start);
    const context = { document: { documentElement: { lang: 'en' }, createElement: node }, $: () => list }; vm.createContext(context);
    vm.runInContext('let footerCatalogue;\n' + site.slice(start, end) + '\nthis.draw = drawFooterProjects;', context);
    const sliderStart = site.indexOf('function newestProjects('), sliderEnd = site.indexOf('const projectArrows', sliderStart);
    vm.runInContext(site.slice(sliderStart, sliderEnd) + '\nthis.newest = newestProjects;', context);
    const newestIds = data => Array.from(context.newest(data.projects.map(p => [p.name, '', '', '', '', '', '', {}, p.slug, p.created_at, p.id])), p => p[10]);
    const ids = [], snapshot = async () => { const data = await api('GET', '/api/content'); context.draw(data); return data; };
    const rendered = () => list.children.map(li => li.children[0]);
    for (let i = 0; i < 7; i++) {
      const result = await api('POST', '/api/admin/projects', { name: 'مشروع ' + i, name_en: 'Project ' + i, status: 'dev', cat: 'trade' }); ids.push(result.item.id);
      await new Promise(resolve => setTimeout(resolve, 12));
    }
    let data = await snapshot(); assert.deepEqual(rendered().map(a => a.dataset.footerProject), ids.slice().reverse().slice(0, 5));
    assert.deepEqual(newestIds(data), ids.slice().reverse().slice(0, 6));
    const originalDate = data.projects.find(p => p.id === ids[0]).created_at;
    await api('PUT', '/api/admin/projects/' + ids[0], { name: 'الأقدم معدل', name_en: 'Edited oldest', status: 'dev', cat: 'trade' });
    data = await snapshot(); assert.equal(data.projects.find(p => p.id === ids[0]).created_at, originalDate);
    assert.deepEqual(rendered().map(a => a.dataset.footerProject), ids.slice().reverse().slice(0, 5));
    assert.deepEqual(newestIds(data), ids.slice().reverse().slice(0, 6));
    await api('PUT', '/api/admin/projects/' + ids[4], { name: 'اسم معدل', name_en: 'Edited name', status: 'dev', cat: 'trade' });
    await snapshot(); const edited = rendered().find(a => a.dataset.footerProject === ids[4]);
    assert.equal(edited.textContent, 'Edited name'); assert.equal(edited.href, '/projects/edited-name');
    await api('DELETE', '/api/admin/projects/' + ids[6]); data = await snapshot();
    assert.deepEqual(rendered().map(a => a.dataset.footerProject), ids.slice(0, 6).reverse().slice(0, 5));
    assert.deepEqual(newestIds(data), ids.slice(0, 6).reverse());
    const added = await api('POST', '/api/admin/projects', { name: 'أحدث مشروع', name_en: 'Newest project', status: 'dev', cat: 'trade' });
    await snapshot(); assert.equal(rendered()[0].dataset.footerProject, added.item.id); assert.equal(rendered()[0].href, '/projects/newest-project');
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('About CTA reuses the particle canvas and disconnects observers when removed', () => {
  const start = site.indexOf('function initFinalCanvas(fc)'), end = site.indexOf("['finalCv', 'contactCv'].forEach", start);
  let next, disconnected = 0;
  class Observer { observe() {} disconnect() { disconnected++; } }
  const context = { dpr: 1, reduce: true, ResizeObserver: Observer, IntersectionObserver: Observer, requestAnimationFrame: fn => { next = fn; } };
  vm.createContext(context); vm.runInContext(site.slice(start, end) + '\nthis.init = initFinalCanvas;', context);
  const canvas = { isConnected: true, parentElement: { clientWidth: 300, clientHeight: 160 }, getContext: () => ({ setTransform() {} }) };
  context.init(canvas); assert.equal(canvas.width, 300); assert.equal(canvas.height, 160);
  canvas.isConnected = false; next(); assert.equal(disconnected, 2);
});

test('footer WhatsApp icon retains the accessible localized label and configured link in every theme', () => {
  for (const lang of ['ar', 'en']) for (const theme of ['dark', 'light', 'pink', 'mono']) {
    const elements = Object.fromEntries(['trustStrip', 'firmFooter', 'contactLinks'].map(id => [id, { innerHTML: '' }]));
    const control = () => ({ setAttribute() {}, classList: { toggle() {} }, querySelector() { return control(); } });
    const fields = new Proxy({}, { get: () => ({ ar: 'واتساب', en: 'WhatsApp' }) });
    const document = { documentElement: { lang, dataset: { theme } }, getElementById: id => elements[id], createElement: control, body: { append() {} }, addEventListener() {} };
    const context = { document, URL, window: { CompanyInfo: { fields, chamberUrl: '' }, SAINTRA_CONTENT: { settings: { whatsapp: '+963 997 778 636' } } } };
    vm.runInNewContext(registration, context);
    const footer = elements.contactLinks.innerHTML, label = lang === 'ar' ? 'واتساب' : 'WhatsApp';
    assert.match(footer, /class="footer-wa" href="https:\/\/wa\.me\/963997778636"/);
    assert.match(footer, /<svg[^>]*aria-hidden="true"/); assert.match(footer, /class="footer-wa-label"/);
    assert.ok(footer.includes('data-content-key="legal:whatsapp">' + label)); assert.match(footer, /<bdi dir="ltr">\+963997778636<\/bdi>/);
    assert.ok(context.window.Registration.render(true).includes('data-content-key="legal:whatsapp">' + label));
  }
});
