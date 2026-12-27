import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const site = readFileSync(join(root, 'index.html'), 'utf8');
const start = site.indexOf('/* Projects: the public catalogue');
const end = site.indexOf('/* الأقسام والخدمات والمستثمرون */', start);

function harness(width = 1200, size = 8) {
  const nodes = Object.fromEntries(['prods', 'homeProjectPager', 'tabs', 'projectGrid', 'pager'].map(id => [id, {
    innerHTML: '', hidden: false, setAttribute(name, value) { this[name] = value; }, addEventListener(name, fn) { this[name] = fn; }, querySelector() { return null; }, scrollIntoView() {}
  }]));
  let homeHtml = '';
  Object.defineProperty(nodes.prods, 'innerHTML', {
    get() { return homeHtml; }, set(value) {
      homeHtml = value;
      this.firstElementChild = {
        style: { setProperty(name, value) { this[name] = value; } },
        children: [...value.matchAll(/data-slug="([^"]+)"/g)].map(m => ({ slug: m[1], inert: false, setAttribute(name, value) { this[name] = value; } }))
      };
    }
  });
  const queries = [], handlers = {};
  const projects = Array.from({ length: size }, (_, i) => ['Project ' + i, 'Type', 'Description', 'dev', 'In progress', i % 2 ? 'biz' : 'trade', '', {}, 'project-' + i, `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00Z`, String(i)]);
  const context = {
    P: projects, CATS: [['all', 'All'], ['biz', 'Business'], ['trade', 'Trade']], ini: s => s[0],
    window: { __isEN: () => true }, $: id => nodes[id] || null,
    document: { addEventListener(name, fn) { handlers[name] = fn; } },
    matchMedia(query) { const q = { query, matches: width <= (query.includes('620') ? 620 : 960), addEventListener(name, fn) { this.change = fn; } }; queries.push(q); return q; }
  };
  vm.createContext(context);
  assert.ok(start >= 0 && end > start);
  vm.runInContext(site.slice(start, end) + '\nthis.draw = drawProjects; this.tabs = drawTabs; this.newest = newestProjects; this.setPage = n => projectPageNum = n; this.getPage = () => projectPageNum; this.setCategory = c => cat = c;', context);
  return { context, projects, nodes, queries, handlers };
}

const slugs = node => [...node.innerHTML.matchAll(/data-slug="([^"]+)"/g)].map(m => m[1]);
const visibleHome = node => node.firstElementChild.children.filter(card => !card.inert).map(card => card.slug);

test('Home shows the six newest by creation date in a single responsive row', () => {
  const h = harness();
  assert.deepEqual(visibleHome(h.nodes.prods), ['project-7', 'project-6', 'project-5']);
  assert.equal(h.nodes.homeProjectPager.hidden, false);
  assert.equal(h.nodes.homeProjectPager['aria-label'], 'Project slider navigation');
  assert.match(h.nodes.homeProjectPager.innerHTML, /Page 1 of 4/);
  assert.deepEqual(Array.from(h.context.newest(h.projects), p => p[8]), ['project-7', 'project-6', 'project-5', 'project-4', 'project-3', 'project-2']);
  const track = h.nodes.prods.firstElementChild;
  h.nodes.homeProjectPager.click({ target: { closest: () => ({ dataset: { projectStep: '1' }, disabled: false }) } });
  assert.equal(h.nodes.prods.firstElementChild, track);
  assert.deepEqual(visibleHome(h.nodes.prods), ['project-6', 'project-5', 'project-4']);
  assert.match(track.style['--slider-offset'], /^calc\(33\.333/);
  assert.equal(track.children[0]['aria-hidden'], 'true'); assert.match(h.nodes.homeProjectPager.innerHTML, /Page 2 of 4/);
  h.queries[1].matches = true; h.queries[1].change(); assert.equal(visibleHome(h.nodes.prods).length, 2); assert.match(h.nodes.homeProjectPager.innerHTML, /Page 2 of 5/);
  h.queries[0].matches = true; h.queries[0].change(); assert.equal(visibleHome(h.nodes.prods).length, 1); assert.match(h.nodes.homeProjectPager.innerHTML, /Page 2 of 6/);
  h.projects.splice(0, h.projects.length - 1); h.context.draw(); assert.equal(h.nodes.homeProjectPager.hidden, true);
  assert.match(site, /\.project-track\.is-centered\{justify-content:center/);
  assert.match(site, /\.project-slider \.prod\{flex:0 0 var\(--project-width\)/);
  assert.match(site, /\.project-track\{[^}]*transition:transform/);
  assert.match(site, /\[dir=ltr\] \.project-track\{transform:translateX\(calc\(0px - var\(--slider-offset,0px\)\)\)/);
  assert.match(site, /@media\(prefers-reduced-motion:reduce\)\{\*,\*::before,\*::after\{animation:none!important;transition:none!important\}/);
});

test('Projects filters and pagination use 6, 4 or 1 card, reset and hide controls when unnecessary', () => {
  const h = harness(); h.context.tabs();
  assert.equal(slugs(h.nodes.projectGrid).length, 6); assert.equal(h.nodes.pager.hidden, false);
  h.context.setPage(2); h.context.draw(); assert.deepEqual(slugs(h.nodes.projectGrid), ['project-6', 'project-7']);
  h.handlers.click({ target: { closest: selector => selector === '#tabs [data-k]' ? { dataset: { k: 'biz' } } : null } });
  assert.equal(h.context.getPage(), 1); assert.deepEqual(slugs(h.nodes.projectGrid), ['project-1', 'project-3', 'project-5', 'project-7']); assert.equal(h.nodes.pager.hidden, true);
  h.context.setCategory('all'); h.queries[1].matches = true; h.queries[1].change(); assert.equal(slugs(h.nodes.projectGrid).length, 4); assert.equal(h.nodes.pager.hidden, false);
  h.queries[0].matches = true; h.queries[0].change(); assert.equal(slugs(h.nodes.projectGrid).length, 1);
  assert.match(h.nodes.projectGrid.innerHTML, /href="\/projects\/project-0"/);
  assert.match(h.nodes.pager.innerHTML, /Page 1 of 8/);
  const visited = [];
  for (let n = 1; n <= 8; n++) { h.context.setPage(n); h.context.draw(); visited.push(...slugs(h.nodes.projectGrid)); }
  assert.deepEqual(visited, h.projects.map(p => p[8]));
  h.context.window.__isEN = () => false; h.context.draw();
  assert.equal(h.nodes.homeProjectPager['aria-label'], 'التنقل بين المشاريع');
  assert.match(h.nodes.homeProjectPager.innerHTML, /الصفحة 1 من 6/);
  assert.match(h.nodes.homeProjectPager.innerHTML, />1<\/span> \/ 6/);
  assert.match(h.nodes.pager.innerHTML, /الصفحة 8 من 8/);
  assert.match(h.nodes.pager.innerHTML, />8<\/span> \/ 8/);
});

test('legacy project category anchors select the matching filter and scroll', () => {
  const h = harness(); let scrolled = false; h.nodes.tabs.scrollIntoView = () => { scrolled = true; };
  const a = site.indexOf('window.__goCat = id =>'), b = site.indexOf('function atomCanvas', a);
  h.context.reduce = true; h.context.requestAnimationFrame = fn => fn();
  vm.runInContext(site.slice(a, b), h.context);
  assert.equal(h.context.window.__goCat('trade'), true); assert.equal(scrolled, true);
  assert.deepEqual(slugs(h.nodes.projectGrid), ['project-0', 'project-2', 'project-4', 'project-6']);
  assert.equal(h.context.window.__goCat('missing'), false);
});

test('Projects route initializes its listing without modifying the page element binding', () => {
  const h = harness(); h.context.hero = () => ''; h.context.endCards = () => '';
  const a = site.indexOf(' products(p) {', site.indexOf('const R = {')), b = site.indexOf(' roadmap(p) {', a);
  assert.ok(a > 0 && b > a);
  vm.runInContext('const page = {}; const route = {' + site.slice(a, b) + '}; this.renderRoute = route.products;', h.context);
  h.context.setPage(3); const markup = h.context.renderRoute({});
  assert.equal(h.context.getPage(), 1); assert.match(markup, /id="projectGrid"/); assert.match(markup, /id="tabs"/);
});
