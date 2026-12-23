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
const pageIds = ['services', 'enterprise', 'products', 'roadmap', 'about', 'careers', 'tech', 'faq', 'privacy', 'terms'];

function harness(initial) {
  const entries = [new URL(initial).href]; let index = 0, current = entries[0];
  const location = {};
  for (const key of ['href', 'pathname', 'hash', 'search', 'origin', 'protocol']) Object.defineProperty(location, key, { get: () => new URL(current)[key] });
  const events = {}, elements = {};
  const home = { hidden: false, contains: el => !!el.home }, page = { hidden: true, innerHTML: '', querySelector: () => null };
  const element = (id, inHome = false) => elements[id] = { home: inHome, scrolled: 0, classList: { remove() {} }, setAttribute() {}, matches: () => false, focus() {}, scrollIntoView() { this.scrolled++; }, click() { this.clicked = true; } };
  for (const id of ['top', 'contact', 'products']) element(id, true);
  for (const id of ['drawer', 'burger', 'cartX', 'lg-0', 'cat-trade']) element(id);
  const history = {
    pushState(_state, _title, url) { current = new URL(url, current).href; entries.splice(++index); entries.push(current); },
    replaceState(_state, _title, url) { current = new URL(url, current).href; entries[index] = current; }
  };
  const doc = { title: '', getElementById: id => elements[id] || null, querySelectorAll: () => [], addEventListener: (name, fn) => { if (name === 'click') events.click = fn; } };
  const context = {
    window: { scrollTo() {} }, document: doc, location, history, URL, home, page,
    byId: Object.fromEntries(pageIds.map(id => [id, { nav: id }])),
    R: Object.fromEntries(pageIds.map(id => [id, () => id])),
    PROJECTS_BG: 'atoms', raf: 0, reduce: true, cancelAnimationFrame() {}, animate() {},
    $: id => elements[id], requestAnimationFrame: fn => fn(),
    addEventListener: (name, fn) => { events[name] = fn; }, projectSlugs: []
  };
  vm.createContext(context);
  vm.runInContext(routing, context);
  vm.runInContext("function projectPage(slug, push) { projectSlugs.push(slug); home.hidden = true; page.hidden = false; page.innerHTML = 'project:' + slug; if (push) setRoute('p/' + encodeURIComponent(slug)); }\n" + routeCode, context);
  return {
    location, home, page, elements, context,
    click(href, options = {}) {
      const a = { target: options.target || '', getAttribute: () => href, hasAttribute: () => false, closest: selector => selector === '#cart' && options.cart ? {} : null };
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

test('navigation, project links, home anchors, and history use the right URLs', () => {
  const h = harness('http://localhost:8787/services');
  assert.equal(h.page.innerHTML, 'services');
  assert.equal(h.click('/projects').prevented, true); assert.equal(h.location.pathname, '/projects'); assert.equal(h.page.innerHTML, 'products');
  h.click('/projects/lavie'); assert.equal(h.page.innerHTML, 'project:lavie'); assert.equal(h.location.pathname, '/projects/lavie');
  h.click('#contact'); assert.equal(h.location.pathname, '/'); assert.equal(h.location.hash, '#contact'); assert.equal(h.home.hidden, false); assert.equal(h.elements.contact.scrolled, 1);
  h.move(-1); assert.equal(h.location.pathname, '/projects/lavie'); assert.equal(h.page.innerHTML, 'project:lavie');
  h.move(-1); assert.equal(h.location.pathname, '/projects'); assert.equal(h.page.innerHTML, 'products');
  h.move(1); assert.equal(h.page.innerHTML, 'project:lavie');
  assert.equal(h.click('/services', { ctrlKey: true }).prevented, undefined); assert.equal(h.location.pathname, '/projects/lavie');
  h.click('/projects', { cart: true }); assert.equal(h.elements.cartX.clicked, true);
});

test('legacy links and direct section anchors retain their destinations', () => {
  const h = harness('http://localhost:8787/?lang=en#/p/lavie');
  assert.equal(h.location.pathname, '/projects/lavie'); assert.equal(h.location.search, '?lang=en'); assert.equal(h.page.innerHTML, 'project:lavie');
  h.click('#/services'); assert.equal(h.location.pathname, '/services'); assert.equal(h.page.innerHTML, 'services');
  const direct = harness('http://localhost:8787/services#contact');
  assert.equal(direct.location.pathname, '/'); assert.equal(direct.location.hash, '#contact'); assert.equal(direct.elements.contact.scrolled, 1);
  const crossPage = harness('http://localhost:8787/about'); crossPage.click('/services#contact');
  assert.equal(crossPage.location.pathname, '/'); assert.equal(crossPage.location.hash, '#contact'); assert.equal(crossPage.elements.contact.scrolled, 1);
  const legal = harness('http://localhost:8787/privacy#lg-0'); assert.equal(legal.location.pathname, '/privacy'); assert.equal(legal.elements['lg-0'].scrolled, 1);
  legal.click('/privacy#lg-0'); assert.equal(legal.location.pathname, '/privacy'); assert.equal(legal.elements['lg-0'].scrolled, 2);
  const category = harness('http://localhost:8787/projects#cat-trade'); assert.equal(category.page.innerHTML, 'products'); assert.equal(category.elements['cat-trade'].scrolled, 1);
  category.click('/projects#cat-trade'); assert.equal(category.location.pathname, '/projects'); assert.equal(category.elements['cat-trade'].scrolled, 2);
  const encoded = harness('http://localhost:8787/projects/%D8%A7'); assert.equal(encoded.page.innerHTML, 'project:ا');
});
