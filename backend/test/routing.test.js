import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const site = readFileSync(join(root, 'index.html'), 'utf8');
const routing = readFileSync(join(root, 'routing.js'), 'utf8');
const routeCode = site.slice(site.indexOf('const routes = window.SAINTRA_ROUTES;'), site.indexOf('renderLocation();', site.indexOf("addEventListener('popstate', renderLocation);")) + 'renderLocation();'.length);
const pageIds = ['services', 'enterprise', 'products', 'roadmap', 'about', 'privacy', 'terms', 'contact', 'legal'];

test('fixed public header has a matching spacer and keeps anchor clearance', () => {
  assert.match(site, /header\{position:fixed;top:0;inset-inline:0;/);
  assert.match(site, /\.header-space\{height:67px\}/);
  assert.match(site, /<body>\s*<div class="header-space" aria-hidden="true"><\/div>\s*<header>/);
  assert.match(site, /html\{[^}]*scrollbar-gutter:stable/);
  const padding = Number(site.match(/html\{[^}]*scroll-padding-top:(\d+)px/)[1]);
  assert.ok(padding >= 67);
});

function harness(initial) {
  const entries = [new URL(initial).href]; let index = 0, current = entries[0];
  const location = {};
  for (const key of ['href', 'pathname', 'hash', 'search', 'origin', 'protocol']) Object.defineProperty(location, key, { get: () => new URL(current)[key] });
  const events = {}, elements = {}, scrolls = [];
  const home = { hidden: false, contains: el => !!el.home }, page = { hidden: true, innerHTML: '', querySelector: () => null }, contactPage = { hidden: true };
  const element = (id, inHome = false) => elements[id] = { home: inHome, scrolled: 0, classList: { remove() {} }, setAttribute() {}, matches: () => false, focus() {}, scrollIntoView() { this.scrolled++; }, click() { this.clicked = true; } };
  for (const id of ['top', 'contact', 'products']) element(id, true);
  for (const id of ['drawer', 'burger', 'lg-0', 'cat-trade', 'chair', 'footerFaq', 'page-faq']) element(id);
  const history = {
    pushState(_state, _title, url) { current = new URL(url, current).href; entries.splice(++index); entries.push(current); },
    replaceState(_state, _title, url) { current = new URL(url, current).href; entries[index] = current; }
  };
  const doc = { title: '', documentElement: { lang: 'ar' }, querySelector: () => null, getElementById: id => elements[id] || null, querySelectorAll: () => [], addEventListener: (name, fn) => { if (name === 'click') events.click = fn; } };
  const context = {
    window: { scrollTo(options) { scrolls.push(options); } }, document: doc, location, history, URL, home, page, contactPage,
    byId: Object.fromEntries(pageIds.map(id => [id, { nav: id }])),
    R: Object.fromEntries(pageIds.map(id => [id, () => id])),
    PROJECTS_BG: 'atoms', raf: 0, reduce: true, cancelAnimationFrame() {}, animate() {}, drawTabs() {}, drawProjects() {},
    $: id => elements[id], requestAnimationFrame: fn => fn(), setDrawerOpen() {}, initFinalCanvas() {},
    addEventListener: (name, fn) => { events[name] = fn; }, projectSlugs: []
  };
  vm.createContext(context);
  vm.runInContext(routing, context);
  vm.runInContext("function projectPage(slug, push) { projectSlugs.push(slug); home.hidden = true; page.hidden = false; page.innerHTML = 'project:' + slug; if (push) setRoute('p/' + encodeURIComponent(slug)); }\n" + routeCode, context);
  return {
    location, home, page, contactPage, elements, context, scrolls,
    click(href, options = {}) {
      const a = { target: options.target || '', getAttribute: () => href, hasAttribute: () => false, closest: () => null };
      const event = { target: { closest: () => a }, button: 0, preventDefault() { this.prevented = true; }, stopImmediatePropagation() {}, ...options };
      events.click(event); return event;
    },
    move(step) { index += step; current = entries[index]; events.popstate(); if (events.hashchange) events.hashchange(); }
  };
}

test('all public page IDs and legacy fragments map to clean routes', () => {
  const c = { window: {} }; vm.runInNewContext(routing, c); const r = c.window.SAINTRA_ROUTES;
  for (const id of pageIds) {
    const path = id === 'products' ? '/projects' : '/' + id;
    assert.equal(r.toPath(id), path); assert.equal(r.fromPath(path), id); assert.equal(r.fromLegacy('#/' + id), id);
  }
  assert.equal(r.fromPath('/projects/lavie'), 'p/lavie');
  assert.equal(r.fromLegacy('#/p/lavie'), 'p/lavie');
  assert.equal(r.toPath('p/lavie'), '/projects/lavie');
  assert.equal(r.fromPath('/dashboard/'), null); assert.equal(r.fromPath('/api/projects'), null);
});

test('retired page URLs return visitors to Home', () => {
  for (const url of ['http://localhost:8787/tech', 'http://localhost:8787/#/tech', 'http://localhost:8787/careers', 'http://localhost:8787/#/careers', 'http://localhost:8787/faq', 'http://localhost:8787/#/faq']) {
    const h = harness(url);
    assert.equal(h.location.pathname, '/');
    assert.equal(h.location.hash, '');
    assert.equal(h.home.hidden, false);
  }
});

test('footer FAQ follows the current page and scrolls without leaving it', () => {
  const h = harness('http://localhost:8787/services');
  assert.equal(h.elements.footerFaq.hidden, false);
  assert.equal(h.click('#page-faq').prevented, true);
  assert.equal(h.location.pathname, '/services'); assert.equal(h.location.hash, '#page-faq');
  assert.equal(h.elements['page-faq'].scrolled, 1);
  h.click('/about'); assert.equal(h.elements.footerFaq.hidden, true);
  h.move(-1); assert.equal(h.location.pathname, '/services'); assert.equal(h.elements.footerFaq.hidden, false);
  h.click('/enterprise'); assert.equal(h.elements.footerFaq.hidden, false);
  h.click('/contact'); assert.equal(h.elements.footerFaq.hidden, true);
});

test('navigation, project links, home anchors, and history use the right URLs', () => {
  const h = harness('http://localhost:8787/services');
  assert.equal(h.page.innerHTML, 'services');
  assert.equal(h.click('/projects').prevented, true); assert.equal(h.location.pathname, '/projects'); assert.equal(h.page.innerHTML, 'products');
  h.click('/projects/lavie'); assert.equal(h.page.innerHTML, 'project:lavie'); assert.equal(h.location.pathname, '/projects/lavie');
  h.click('#contact'); assert.equal(h.location.pathname, '/contact'); assert.equal(h.location.hash, ''); assert.equal(h.contactPage.hidden, false); assert.equal(h.home.hidden, true);
  h.move(-1); assert.equal(h.location.pathname, '/projects/lavie'); assert.equal(h.page.innerHTML, 'project:lavie');
  h.move(-1); assert.equal(h.location.pathname, '/projects'); assert.equal(h.page.innerHTML, 'products');
  h.move(1); assert.equal(h.page.innerHTML, 'project:lavie');
  assert.equal(h.click('/services', { ctrlKey: true }).prevented, undefined); assert.equal(h.location.pathname, '/projects/lavie');
});

test('legacy links and direct section anchors retain their destinations', () => {
  const h = harness('http://localhost:8787/?lang=en#/p/lavie');
  assert.equal(h.location.pathname, '/projects/lavie'); assert.equal(h.location.search, '?lang=en'); assert.equal(h.page.innerHTML, 'project:lavie');
  h.click('#/services'); assert.equal(h.location.pathname, '/services'); assert.equal(h.page.innerHTML, 'services');
  const direct = harness('http://localhost:8787/services#contact');
  assert.equal(direct.location.pathname, '/contact'); assert.equal(direct.location.hash, ''); assert.equal(direct.contactPage.hidden, false);
  const crossPage = harness('http://localhost:8787/about'); crossPage.click('/services#contact');
  assert.equal(crossPage.location.pathname, '/contact'); assert.equal(crossPage.location.hash, ''); assert.equal(crossPage.contactPage.hidden, false);
  const clean = harness('http://localhost:8787/contact'); assert.equal(clean.contactPage.hidden, false); assert.equal(clean.context.document.title, 'تواصل معنا · ساينترا');
  const legacy = harness('http://localhost:8787/#/contact'); assert.equal(legacy.location.pathname, '/contact'); assert.equal(legacy.contactPage.hidden, false);
  const legal = harness('http://localhost:8787/privacy#lg-0'); assert.equal(legal.location.pathname, '/privacy'); assert.equal(legal.elements['lg-0'].scrolled, 1);
  legal.click('/privacy#lg-0'); assert.equal(legal.location.pathname, '/privacy'); assert.equal(legal.elements['lg-0'].scrolled, 2);
  const category = harness('http://localhost:8787/projects#cat-trade'); assert.equal(category.page.innerHTML, 'products'); assert.equal(category.elements['cat-trade'].scrolled, 1);
  category.click('/projects#cat-trade'); assert.equal(category.location.pathname, '/projects'); assert.equal(category.elements['cat-trade'].scrolled, 2);
  const encoded = harness('http://localhost:8787/projects/%D8%A7'); assert.equal(encoded.page.innerHTML, 'project:ا');
});


test('contact links render the form without a reload and restore route history', () => {
  assert.match(site, /<script src="routing\.js\?v=legal-1"><\/script>/);
  const h = harness('http://localhost:8787/');
  assert.equal(h.home.hidden, false); assert.equal(h.contactPage.hidden, true);
  assert.equal(h.click('/contact').prevented, true);
  assert.equal(h.location.pathname, '/contact'); assert.equal(h.home.hidden, true); assert.equal(h.contactPage.hidden, false); assert.equal(h.page.hidden, true);
  assert.equal(h.scrolls.at(-1).top, 0); assert.equal(h.scrolls.at(-1).behavior, 'auto');
  h.move(-1); assert.equal(h.location.pathname, '/'); assert.equal(h.home.hidden, false); assert.equal(h.contactPage.hidden, true);
  h.move(1); assert.equal(h.location.pathname, '/contact'); assert.equal(h.home.hidden, true); assert.equal(h.contactPage.hidden, false); assert.equal(h.scrolls.at(-1).top, 0);
  const refresh = harness(h.location.href); assert.equal(refresh.contactPage.hidden, false); assert.equal(refresh.home.hidden, true); assert.equal(refresh.scrolls.at(-1).top, 0);
  h.click('/services'); assert.equal(h.contactPage.hidden, true); assert.equal(h.page.hidden, false);
  h.click('/contact'); assert.equal(h.contactPage.hidden, false); assert.equal(h.page.hidden, true); assert.equal(h.scrolls.at(-1).top, 0);
});

test('the moved company vision and legacy chair anchor open on About', () => {
  const direct = harness('http://localhost:8787/#chair');
  assert.equal(direct.location.pathname, '/about'); assert.equal(direct.location.hash, '#chair');
  assert.equal(direct.page.innerHTML, 'about'); assert.equal(direct.elements.chair.scrolled, 1);
  const h = harness('http://localhost:8787/services');
  h.click('#chair'); assert.equal(h.location.pathname, '/about'); assert.equal(h.location.hash, '#chair');
  assert.equal(h.page.innerHTML, 'about'); assert.equal(h.elements.chair.scrolled, 1);
  h.move(-1); assert.equal(h.page.innerHTML, 'services');
  h.move(1); assert.equal(h.page.innerHTML, 'about'); assert.equal(h.elements.chair.scrolled, 2);
});

test('service card links route to the services page and open the correct card', () => {
  const h = harness('http://localhost:8787/about'); let opened = '';
  h.context.window.__goService = id => { opened = id; return true; };
  h.click('/services#service-example-id');
  assert.equal(h.location.pathname, '/services'); assert.equal(h.page.innerHTML, 'services');
  assert.equal(opened, 'example-id');
});
