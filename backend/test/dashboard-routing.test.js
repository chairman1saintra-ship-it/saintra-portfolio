import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dashboard = readFileSync(join(root, 'dashboard', 'index.html'), 'utf8');
const seed = JSON.parse(dashboard.match(/^const SEED = (.*);$/m)[1]);
const navCode = dashboard.slice(dashboard.indexOf('const NAV = ['), dashboard.indexOf('\n];', dashboard.indexOf('const NAV = [')) + 3);
const mappingCode = dashboard.slice(dashboard.indexOf('const dashboardPath = '), dashboard.indexOf('const SIDEBAR_SCROLL_KEY = '));
const goCode = dashboard.match(/^function go\(v, \{ replace = false \} = \{\}\) .*$/m)[0];

function routes(initial) {
  let url = new URL(initial), entries = [url.href], index = 0;
  const location = {};
  for (const k of ['pathname', 'search', 'protocol', 'href']) Object.defineProperty(location, k, { get: () => url[k] });
  const seen = [], denied = new Set();
  const context = {
    SEED: seed, PAGE_TABS: seed.tabs.filter(t => !['tech', 'careers', 'faq'].includes(t.id)), location, MSG: {}, clearInterval() {}, document: { body: { classList: { toggle() {} } } },
    history: {
      pushState(_s, _t, p) { url = new URL(p, url); entries.splice(++index); entries.push(url.href); },
      replaceState(_s, _t, p) { url = new URL(p, url); entries[index] = url.href; }
    },
    can: p => !denied.has(p), VIEW_PERM: v => v, renderNav() {}, restoreSidebar() {}, rememberSidebar() {}, pageView: id => seen.push('page:' + id),
    listView: id => seen.push(id), VIEWS_R: { overview: () => seen.push('overview'), settings: () => seen.push('settings') },
    window: { scrollTo() {} }
  };
  vm.createContext(context);
  vm.runInContext(navCode + '\n' + mappingCode + '\n' + goCode + '\nthis.go = go; this.view = dashboardView; this.path = dashboardPath; this.current = () => cur;', context);
  return { context, location, seen, denied, move(n) { index += n; url = new URL(entries[index]); context.go(context.view(location.pathname), { replace: true }); } };
}

test('all dashboard tabs have distinct clean paths', () => {
  const h = routes('http://localhost:8787/dashboard/');
  const views = ['overview', 'messages', 'projects', 'roadmap', 'services', 'departments', 'faq', 'users', 'settings', ...seed.tabs.filter(t => !['tech', 'careers', 'faq'].includes(t.id)).map(t => 'page:' + t.id)];
  const paths = views.map(v => h.context.path(v)); assert.equal(new Set(paths).size, views.length);
  for (let i = 0; i < views.length; i++) assert.equal(h.context.view(paths[i]), views[i], paths[i]);
  assert.equal(h.context.path('projects'), '/dashboard/projects');
  assert.equal(h.context.path('page:products'), '/dashboard/pages/projects');
  assert.equal(h.context.view('/dashboard/'), 'overview'); assert.equal(h.context.view('/dashboard/index.html'), 'overview');
  for (const path of ['/dashboard/applications', '/dashboard/pages/careers', '/dashboard/pages/tech', '/dashboard/pages/faq']) assert.equal(h.context.view(path), 'overview');
});

test('direct tab, refresh, history, and denied permissions select the right view', () => {
  const h = routes('http://localhost:8787/dashboard/pages/home?x=1');
  h.context.go(h.context.view(h.location.pathname), { replace: true }); assert.equal(h.context.current(), 'page:home');
  h.context.go('projects'); assert.equal(h.location.pathname, '/dashboard/projects'); assert.equal(h.location.search, '?x=1');
  h.context.go('page:products'); assert.equal(h.location.pathname, '/dashboard/pages/projects');
  h.move(-1); assert.equal(h.context.current(), 'projects'); h.move(-1); assert.equal(h.context.current(), 'page:home'); h.move(1); assert.equal(h.context.current(), 'projects');
  h.denied.add('page:home'); h.context.go('page:home'); assert.equal(h.context.current(), 'overview'); assert.equal(h.location.pathname, '/dashboard/overview');
});

test('permission aliases protect project management and page-content tabs', () => {
  const canCode = dashboard.match(/^const can = .*$/m)[0];
  const viewCode = dashboard.match(/^const VIEW_PERM = .*$/m)[0];
  const c = { API: { user: { role: 'admin', perms: ['products'] } }, online: () => true };
  vm.createContext(c); vm.runInContext(canCode + '\n' + viewCode + '\nthis.can = can; this.viewPerm = VIEW_PERM;', c);
  assert.equal(c.can(c.viewPerm('projects')), true); assert.equal(c.can(c.viewPerm('page:products')), false);
  assert.equal(c.can(c.viewPerm('page:home')), false);
  c.API.user.perms = ['content']; assert.equal(c.can(c.viewPerm('page:home')), true); assert.equal(c.can(c.viewPerm('projects')), false);
});

test('an authenticated direct URL is rendered after the session is checked', async () => {
  const start = dashboard.indexOf("addEventListener('popstate', () => go(dashboardView(location.pathname)");
  const end = dashboard.indexOf('startDashboard();', start) + 'startDashboard();'.length;
  let resolvePull; const seen = [], promise = new Promise(resolve => { resolvePull = resolve; });
  const c = { addEventListener() {}, configureBackend: async () => {}, online: () => true, pull: () => promise, go: v => seen.push(v), dashboardView: () => 'page:home', location: { pathname: '/dashboard/pages/home' }, setConn() {}, retryBackend() {}, liveStart() {} };
  vm.createContext(c); vm.runInContext(dashboard.slice(start, end), c);
  assert.equal(seen.length, 0); resolvePull(); await promise; await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(seen, ['page:home']);
});

test('a fresh direct tab prompts for sign-in without changing its route', async () => {
  const start = dashboard.indexOf("addEventListener('popstate', () => go(dashboardView(location.pathname)");
  const end = dashboard.indexOf('startDashboard();', start) + 'startDashboard();'.length;
  const seen = []; const c = { addEventListener() {}, configureBackend: async () => {}, online: () => false, go: v => seen.push(v), dashboardView: () => 'page:home', location: { pathname: '/dashboard/pages/home' }, setConn() {}, retryBackend() {}, showSignIn: () => seen.push('sign-in'), liveStart() {} };
  vm.createContext(c); vm.runInContext(dashboard.slice(start, end), c); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(seen, ['page:home', 'sign-in']);
});

test('sidebar restores a refreshed position and minimally reveals a direct tab', () => {
  const start = dashboard.indexOf("const SIDEBAR_SCROLL_KEY = '");
  const end = dashboard.indexOf("$('nav').addEventListener('click'", start);
  const code = dashboard.slice(start, end);
  function sidebar(saved, position, itemTop) {
    let stored = saved ? JSON.stringify(saved) : null;
    const side = { scrollTop: position, addEventListener() {}, getBoundingClientRect: () => ({ top: 0, bottom: 300 }) };
    const nav = { querySelector: () => ({ getBoundingClientRect: () => ({ top: itemTop - side.scrollTop, bottom: itemTop + 30 - side.scrollTop }) }) };
    Object.defineProperty(nav, 'innerHTML', { set() { side.scrollTop = 0; } });
    const c = { cur: 'page:home', $: id => id === 'side' ? side : nav, NAV: [], can: () => true, VIEW_PERM: x => x, online: () => true, DB: { applications: [] }, sessionStorage: { getItem: () => stored, setItem: (_k, value) => { stored = value; } } };
    vm.createContext(c); vm.runInContext(code + '\nthis.restore = restoreSidebar; this.render = renderNav;', c);
    return { c, side };
  }
  const refresh = sidebar({ view: 'page:home', top: 210 }, 0, 700); refresh.c.render(); refresh.c.restore(); assert.equal(refresh.side.scrollTop, 210);
  refresh.c.render(); assert.equal(refresh.side.scrollTop, 210);
  const direct = sidebar({ view: 'projects', top: 210 }, 0, 400); direct.c.render(); direct.c.restore(); assert.equal(direct.side.scrollTop, 130);
  const visible = sidebar(null, 0, 100); visible.c.render(); visible.c.restore(); assert.equal(visible.side.scrollTop, 0);
});
