import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import vm from 'node:vm';
import { openDb, migrate } from '../src/db.js';
import { createApp } from '../src/app.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const site = readFileSync(join(root, 'index.html'), 'utf8');

test('new search ignores late responses and loads subsequent pages', async () => {
  const start = site.indexOf('async function loadSearch(more = false) {');
  const end = site.indexOf('function resetSearch()', start);
  const pending = [], input = { value: 'old' };
  const context = { URLSearchParams, AbortController, $: () => input, API: () => '', drawPal() {}, searchText: (_ar, en) => en,
    fetch: url => new Promise(resolve => pending.push({ url, resolve })) };
  vm.createContext(context);
  vm.runInContext("let searchItems = [], searchMore = false, searchLoading = false, searchError = '', searchController, searchGeneration = 0;\n" + site.slice(start, end) + "\nthis.run = loadSearch; this.invalidate = () => { searchGeneration++; searchController.abort(); }; this.items = () => searchItems; this.more = () => searchMore;", context);
  const old = context.run(); context.invalidate(); input.value = 'new'; const current = context.run();
  pending[1].resolve({ ok: true, json: async () => ({ items: [{ id: 'new' }], hasMore: true }) }); await current;
  pending[0].resolve({ ok: true, json: async () => ({ items: [{ id: 'old' }], hasMore: false }) }); await old;
  assert.deepEqual(Array.from(context.items(), x => x.id), ['new']); assert.equal(context.more(), true);
  const next = context.run(true); assert.match(pending[2].url, /offset=1/);
  pending[2].resolve({ ok: true, json: async () => ({ items: [{ id: 'second' }], hasMore: false }) }); await next;
  assert.deepEqual(Array.from(context.items(), x => x.id), ['new', 'second']); assert.equal(context.more(), false);
  assert.match(site, /setTimeout\(\(\) => loadSearch\(\), 300\)/);
});

test('show more loads every search result in pages of 20 and disappears at the end', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'saintra-search-pages-')), db = openDb(':memory:'); migrate(db);
  for (let i = 0; i < 41; i++) db.run("INSERT INTO services (id,orig,name,name_en,description,description_en,price,sort,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)", 'pagination-' + i, '', 'خدمة ' + i, 'PaginationFixture ' + i, '', '', '', i, '2026-01-01', '2026-01-01');
  const server = createServer(createApp({ db, config: { jwtSecret: 'x'.repeat(40), uploadDir: dir } }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const origin = 'http://127.0.0.1:' + server.address().port, calls = [], input = { value: 'PaginationFixture' };
    const node = () => ({ children: [], dataset: {}, handlers: {}, append(...items) { this.children.push(...items); }, replaceChildren(...items) { this.children = items; }, setAttribute() {}, addEventListener(name, fn) { this.handlers[name] = fn; } });
    const list = node(), doc = { documentElement: { lang: 'en' }, createElement: node };
    const context = { URLSearchParams, AbortController, document: doc, $: id => id === 'palList' ? list : input, API: () => origin, searchText: (_ar, en) => en, fetch: url => { calls.push(new URL(url)); return fetch(url); } };
    const start = site.indexOf('const drawPal ='), end = site.indexOf('function resetSearch()', start);
    vm.createContext(context); vm.runInContext("let searchItems = [], searchMore = false, searchLoading = false, searchError = '', searchController, searchGeneration = 0, sel = -1;\n" + site.slice(start, end) + '\nthis.run = loadSearch; this.items = () => searchItems;', context);
    const moreButton = () => list.children.flatMap(li => li.children).find(child => child.className === 'pal-more');
    let pending = context.run(); assert.ok(list.children.some(child => child.className === 'pal-state')); assert.equal(moreButton(), undefined); await pending;
    assert.equal(context.items().length, 20); assert.ok(moreButton());
    pending = moreButton().handlers.click(); assert.equal(moreButton(), undefined); await pending; assert.equal(context.items().length, 40); assert.ok(moreButton());
    await moreButton().handlers.click(); assert.equal(context.items().length, 41); assert.equal(moreButton(), undefined);
    const ids = Array.from(context.items(), item => item.id); assert.equal(new Set(ids).size, 41); assert.deepEqual(new Set(ids), new Set(Array.from({ length: 41 }, (_, i) => 'pagination-' + i)));
    assert.deepEqual(calls.map(url => [url.searchParams.get('limit'), url.searchParams.get('offset')]), [['20', '0'], ['20', '20'], ['20', '40']]);
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('refreshing the catalogue preserves an in-progress contact service selection', () => {
  const start = site.indexOf('function syncSearchCatalog(content) {');
  const end = site.indexOf('const drawPal =', start);
  const options = [], select = { value: 'Previous choice', replaceChildren(...items) { options.splice(0, options.length, ...items); }, append(item) { options.push(item); } };
  const content = { projects: [{ id: 'p', slug: 'new-project', name: 'جديد', kind: '', desc: '', status: 'dev', cat: 'biz' }], services: [{ id: 's', name: 'خدمة جديدة', orig: 'default', created_at: '2026-01-01T00:00:00Z' }], i18n: { 'جديد': 'New' } };
  const context = { CONTENT: { i18n: {} }, window: { __I18N: {} }, P: [['old']], SVC: [['old']], SERVICE_DEFAULTS: [['default', '', '<path/>']],
    serviceSelect: select, servicePlaceholder: { value: '' }, document: { documentElement: { lang: 'en' }, createElement: () => ({ dataset: {} }) },
    $: () => ({ innerHTML: '' }), drawTabs() {}, drawProjects() {}, drawHomeServices() {}, updateContactServiceLabels() {}, syncContactServiceClear() {} };
  vm.createContext(context); vm.runInContext(site.slice(start, end) + '\nthis.sync = syncSearchCatalog;', context); context.sync(content);
  assert.equal(context.P[0][8], 'new-project'); assert.equal(context.SVC[0][3], 's'); assert.equal(context.SVC[0][4], '2026-01-01T00:00:00Z');
  assert.equal(select.value, 'Previous choice'); assert.ok(options.some(item => item.value === 'Previous choice'));
  assert.equal(context.window.__I18N['جديد'], 'New');
});

test('search placeholder retains dashboard translations and uses updated defaults', () => {
  const start = site.indexOf('function updateSearchPlaceholder()');
  const end = site.indexOf('const openPal =', start);
  const input = {}, context = { CONTENT: { ar: {}, i18n: {} }, document: { documentElement: { lang: 'ar' } }, $: () => input };
  vm.createContext(context); vm.runInContext(site.slice(start, end) + '\nthis.update = updateSearchPlaceholder;', context);
  context.update(); assert.equal(input.placeholder, 'ابحث عن مشروع أو خدمة…');
  context.CONTENT.ar['ابحث عن منتج أو قسم…'] = 'نص مخصص'; context.update(); assert.equal(input.placeholder, 'نص مخصص');
  context.document.documentElement.lang = 'en'; context.CONTENT.i18n['ابحث عن منتج أو قسم…'] = 'Custom search'; context.update(); assert.equal(input.placeholder, 'Custom search');
});

test('search dropdown uses bounded CSS positioning for both directions', () => {
  assert.match(site, /#pal\{position:absolute;inset:auto;top:calc\(100% \+ 6px\);left:0;right:0;margin-block:0;margin-inline:auto;[^}]*width:min\(560px,calc\(100% - 32px\)\)/);
  assert.match(site, /@media\(min-width:1280px\)\{#pal\{[^}]*inset-inline-end:clamp\(16px,3vw,48px\)/);
  assert.match(site, /#palList\{[^}]*overflow-y:auto;overscroll-behavior:contain/);
  assert.doesNotMatch(site, /function positionPal\(/);
  for (const viewport of [320, 375, 768, 1279]) {
    const width = Math.min(560, viewport - 32);
    assert.ok((viewport - width) / 2 >= 16);
  }
  assert.match(site, /\$\('pal'\)\.show\(\)/); assert.doesNotMatch(site, /\$\('pal'\)\.showModal\(\)/);
});

test('search opens without a backdrop and closes on escape or outside interaction', () => {
  const start = site.indexOf('const openPal =');
  const end = site.indexOf("$('palIn').addEventListener('input'", start);
  const events = {}, input = { value: '', focus() {} }, attrs = {};
  const trigger = { setAttribute(key, value) { attrs[key] = value; }, getClientRects: () => [1], getBoundingClientRect: () => ({ left: 100, right: 140, bottom: 56 }), contains: target => target === 'trigger', focus() { this.focused = true; } };
  const pal = { open: false, style: { setProperty() {} }, show() { this.open = true; }, close() { this.open = false; }, contains: target => target === 'inside' };
  const drawer = { classList: { contains: () => false } }, burger = { ...trigger };
  const elements = { pal, palIn: input, openSearch: trigger, drawer, burger };
  const context = { $: id => elements[id], window: { innerWidth: 800 }, document: { documentElement: { dir: 'ltr' }, querySelector: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0, bottom: 66 }) }), addEventListener: (name, fn) => { events[name] = fn; } }, addEventListener: (name, fn) => { events[name] = fn; }, resetSearch() {}, updateSearchPlaceholder() {} };
  vm.createContext(context); vm.runInContext(site.slice(start, end), context);
  trigger.onclick(); assert.equal(pal.open, true); assert.equal(attrs['aria-expanded'], 'true');
  events.pointerdown({ target: 'inside' }); assert.equal(pal.open, true);
  events.pointerdown({ target: 'elsewhere' }); assert.equal(pal.open, false);
  trigger.onclick(); events.keydown({ key: 'Escape', preventDefault() {} }); assert.equal(pal.open, false); assert.equal(trigger.focused, true);
});

test('search result scroll is contained at both boundaries', () => {
  const start = site.indexOf('function containSearchScroll(e, delta)');
  const end = site.indexOf('let searchTouchY', start);
  const list = { scrollHeight: 500, clientHeight: 100, scrollTop: 0 };
  const context = { $: () => list }; vm.createContext(context);
  vm.runInContext(site.slice(start, end) + '\nthis.contain = containSearchScroll;', context);
  let prevented = false; const event = { preventDefault() { prevented = true; } };
  context.contain(event, -10); assert.equal(prevented, true);
  prevented = false; list.scrollTop = 100; context.contain(event, 10); assert.equal(prevented, false);
  list.scrollTop = 400; context.contain(event, 10); assert.equal(prevented, true);
  prevented = false; list.scrollHeight = 100; context.contain(event, 10); assert.equal(prevented, true);
});

test('sidebar lock restores scroll, overflow and scrollbar padding', () => {
  const start = site.indexOf('let drawerScrollLock = null;');
  const end = site.indexOf("(() => { const drawer = $('drawer');", start);
  for (const stable of [true, false]) {
    const drawerClasses = new Set(), headerClasses = new Set(), attrs = {};
    const classList = set => ({ toggle(name, on) { on ? set.add(name) : set.delete(name); } });
    const drawer = { scrollHeight: 500, clientHeight: 100, scrollTop: 0, classList: classList(drawerClasses) };
    const rootStyle = { overflow: '', overflowX: '', overflowY: '' }, bodyStyle = { overflow: '', overflowX: 'clip', overflowY: '', paddingInlineEnd: '5px' };
    const body = { style: bodyStyle }, header = { classList: classList(headerClasses) };
    const context = { CSS: { supports: () => stable }, getComputedStyle: () => ({ paddingInlineEnd: '5px' }), document: { documentElement: { style: rootStyle, clientWidth: 303 }, body, querySelector: () => header }, window: { innerWidth: 320, scrollY: 742, scrollTo(options) { this.restored = options; } }, $: id => id === 'drawer' ? drawer : { setAttribute(key, value) { attrs[key] = value; } } };
    vm.createContext(context); vm.runInContext(site.slice(start, end) + '\nthis.open = setDrawerOpen; this.contain = containDrawerScroll;', context);
    context.open(true); context.open(true);
    assert.equal(rootStyle.overflow, 'hidden'); assert.equal(bodyStyle.overflow, 'hidden'); assert.equal(bodyStyle.paddingInlineEnd, stable ? '5px' : '22px');
    assert.ok(drawerClasses.has('open')); assert.ok(headerClasses.has('menu-open')); assert.equal(attrs['aria-expanded'], 'true');
    let stopped = false; const event = { preventDefault() { stopped = true; } }; context.contain(event, -1); assert.equal(stopped, true);
    stopped = false; drawer.scrollTop = 100; context.contain(event, 1); assert.equal(stopped, false);
    drawer.scrollTop = 400; context.contain(event, 1); assert.equal(stopped, true);
    context.window.scrollY = 10; context.open(false);
    assert.equal(rootStyle.overflow, ''); assert.equal(bodyStyle.overflow, ''); assert.equal(bodyStyle.overflowX, 'clip'); assert.equal(bodyStyle.paddingInlineEnd, '5px');
    assert.equal(context.window.restored.top, 742); assert.equal(attrs['aria-expanded'], 'false'); assert.ok(!drawerClasses.has('open')); assert.ok(!headerClasses.has('menu-open'));
  }
});

test('sidebar blocks background scrolling and closes when switching to desktop', () => {
  const start = site.indexOf("(() => { const drawer = $('drawer'); let touchY = 0;");
  const end = site.indexOf("$('burger').onclick", start);
  const listeners = {}, drawer = { contains: target => target === 'drawer', addEventListener(name, fn) { listeners['drawer-' + name] = fn; } }, pal = { contains: target => target === 'search' };
  let closed = false;
  const context = { drawerScrollLock: { y: 300 }, $: id => id === 'drawer' ? drawer : pal, document: { addEventListener(name, fn) { listeners['document-' + name] = fn; } }, addEventListener() {}, matchMedia: () => ({ addEventListener(_name, fn) { listeners.desktop = fn; } }), setDrawerOpen(open) { if (!open) closed = true; }, containDrawerScroll() {} };
  vm.createContext(context); vm.runInContext(site.slice(start, end), context);
  let blocked = false; const event = { target: 'background', touches: [{}], preventDefault() { blocked = true; } };
  listeners['document-touchmove'](event); assert.equal(blocked, true);
  blocked = false; listeners['document-wheel'](event); assert.equal(blocked, true);
  blocked = false; listeners['document-wheel']({ ...event, ctrlKey: true }); assert.equal(blocked, false);
  blocked = false; listeners['document-touchmove']({ ...event, target: 'drawer' }); assert.equal(blocked, false);
  listeners.desktop({ matches: true }); assert.equal(closed, true);
});

test('navbar uses one CSS breakpoint without runtime width fitting', () => {
  assert.match(site, /\.nav\{display:flex;align-items:center;justify-content:space-between;[^}]*width:100%;height:66px;flex:none/);
  assert.match(site, /@media\(max-width:1279px\)\{\s*header \.nav\{justify-content:flex-start\}\s*header \.links\{display:none\}/);
  assert.match(site, /header\.menu-open\{display:flex;flex-direction:column;height:100vh;height:100dvh/);
  assert.match(site, /header\.menu-open \.drawer\.open\{display:block;flex:1;width:100%/);
  assert.match(site, /\.links\{[^}]*flex:0 1 auto;min-width:0/);
  assert.doesNotMatch(site, /__fitNav|positionDrawer|nav-compact/);
});

test('desktop and sidebar language controls share the same language state', () => {
  const buttons = Array.from({ length: 2 }, () => ({ handlers: {}, setAttribute(key, value) { this[key] = value; }, addEventListener(name, fn) { this.handlers[name] = fn; } }));
  let applied = 0; const root = { lang: 'ar' }, context = { root, isEN: () => root.lang === 'en', document: { querySelectorAll: () => buttons }, localStorage: { setItem() {} }, apply() { applied++; } };
  const handler = site.split('\n').find(line => line.includes("document.querySelectorAll('#langBtn,#langBtnMobile').forEach(b => b.addEventListener"));
  assert.ok(handler); vm.createContext(context); vm.runInContext(handler, context);
  buttons[1].handlers.click(); assert.equal(root.lang, 'en'); buttons[0].handlers.click(); assert.equal(root.lang, 'ar'); assert.equal(applied, 2);
  const label = site.split('\n').find(line => line.includes("document.querySelectorAll('#langBtn,#langBtnMobile').forEach(b => { b.textContent"));
  context.en = true; vm.runInContext(label, context); assert.deepEqual(buttons.map(b => b.textContent), ['AR', 'AR']);
});

test('active sidebar link follows the public route', () => {
  const start = site.indexOf('const navMark = id =>');
  const end = site.indexOf('let lastLocation', start);
  const links = ['/projects', '/services', '/about'].map(href => ({ href, classList: { toggle(_name, on) { this.on = on; } }, getAttribute() { return this.href; }, setAttribute(key, value) { this[key] = value; }, removeAttribute(key) { delete this[key]; } }));
  const context = { document: { querySelectorAll: () => links }, routes: { toPath: id => '/' + id } };
  vm.createContext(context); vm.runInContext(site.slice(start, end) + '\nthis.mark = navMark;', context);
  context.mark('services'); assert.deepEqual(links.map(link => !!link.classList.on), [false, true, false]); assert.equal(links[1]['aria-current'], 'page');
  context.mark('about'); assert.deepEqual(links.map(link => !!link.classList.on), [false, false, true]); assert.equal(links[1]['aria-current'], undefined);
  assert.match(site, /\.drawer-links a\.on\{[^}]*background:var\(--panel2\)/);
});

test('sidebar appearance and language labels translate through the public language system', () => {
  const mapping = site.split('\n').find(line => line.includes("Object.assign(window.__I18N, { 'المظهر':")); assert.ok(mapping);
  const start = site.indexOf('  const D = window.__I18N || {}, root = document.documentElement');
  const end = site.indexOf('  function initials() {', start);
  const context = { window: { __I18N: {} }, document: { documentElement: { lang: 'en' } }, projectText: value => value };
  vm.createContext(context); vm.runInContext(mapping + '\n' + site.slice(start, end) + '\nthis.translate = doText;', context);
  for (const [ar, en] of [['المظهر', 'Appearance'], ['اللغة', 'Language']]) { const node = { data: ar, parentElement: { tagName: 'SPAN', closest: () => null } }; context.translate(node); assert.equal(node.data, en); }
});

test('every result has a localized project or service label', () => {
  const start = site.indexOf('const drawPal =');
  const end = site.indexOf('async function loadSearch(', start);
  const node = () => ({ children: [], dataset: {}, append(...children) { this.children.push(...children); }, replaceChildren(...children) { this.children = children; }, setAttribute() {}, addEventListener() {} });
  const list = node(), input = { value: 'a' }, document = { documentElement: { lang: 'en' }, createElement: node };
  const context = { document, $: id => id === 'palList' ? list : input, searchText: (ar, en) => document.documentElement.lang === 'en' ? en : ar };
  vm.createContext(context);
  vm.runInContext("let searchItems = [{ type:'project', id:'p', slug:'p', name:'مشروع أ', name_en:'Project A' }, { type:'service', id:'s', name:'خدمة أ', name_en:'Service A' }], searchLoading = false, searchError = '', searchMore = false, sel = -1;\n" + site.slice(start, end) + '\nthis.draw = drawPal;', context);
  context.draw(); assert.equal(list.children.length, 2); assert.equal(list.children[0].children[0].children[1].textContent, 'Project'); assert.equal(list.children[1].children[0].children[1].textContent, 'Service');
  document.documentElement.lang = 'ar'; context.draw(); assert.equal(list.children[0].children[0].children[1].textContent, 'مشروع'); assert.equal(list.children[1].children[0].children[1].textContent, 'خدمة');
});

test('service result opens the page containing its card', () => {
  const start = site.indexOf('window.__goService = id =>');
  const end = site.indexOf("page.addEventListener('click'", start);
  let scrolled = false, focused = false;
  const card = { classList: { add() {} }, setAttribute() {}, scrollIntoView() { scrolled = true; }, focus() { focused = true; } };
  const grid = { innerHTML: '', querySelectorAll: () => [] }, pager = { innerHTML: '' };
  const context = { window: {}, SVC: Array.from({ length: 8 }, (_, i) => ['service ' + i, '', '', 'id-' + i]),
    $: id => id === 'svcG' ? grid : pager, document: { getElementById: id => id === 'service-id-7' ? card : null },
    requestAnimationFrame: fn => fn(), reduce: true };
  vm.createContext(context);
  vm.runInContext("const SVPP = 6; let svPg = 1; const svCards = () => 'page ' + svPg; const svPagerIn = () => 'pager ' + svPg;\n" + site.slice(start, end), context);
  assert.equal(context.window.__goService('id-7'), true); assert.equal(grid.innerHTML, 'page 2');
  assert.equal(pager.innerHTML, 'pager 2'); assert.equal(scrolled, true); assert.equal(focused, true);
  assert.equal(context.window.__goService('missing'), false);
});
