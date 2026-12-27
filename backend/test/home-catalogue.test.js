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
const serviceMap = site.split('\n').find(line => line.includes('if (Array.isArray(CONTENT.services))'));
const projectMap = site.split('\n').find(line => line.includes('if (Array.isArray(projects)) { P.length'));
const serviceStart = site.indexOf('function newestHomeServices('), serviceEnd = site.indexOf("TMQ.addEventListener('change', drawHomeServices)", serviceStart);
const projectStart = site.indexOf('const projectEscape ='), projectEnd = site.indexOf('const projectArrows =', projectStart);

function publicHome(content, compact) {
  const nodes = { svcs: { innerHTML: '' } }, context = {
    CONTENT: content, projects: content.projects, P: [], SVC: [], SERVICE_DEFAULTS: [['', '', '<path/>']],
    STL: { live: 'live', prep: 'prep', dev: 'dev', soon: 'soon', later: 'later' }, TMQ: { matches: compact },
    $: id => nodes[id], ini: name => name[0]
  };
  vm.createContext(context);
  assert.ok(serviceMap && projectMap && serviceEnd > serviceStart && projectEnd > projectStart);
  vm.runInContext(projectMap + '\n' + serviceMap + '\n' + site.slice(projectStart, projectEnd) + '\n' + site.slice(serviceStart, serviceEnd) + '\ndrawHomeServices(); this.projectHtml = newestProjects(P).map(projectCard).join(\'\');', context);
  return { projectHtml: context.projectHtml, serviceHtml: nodes.svcs.innerHTML, services: context.SVC };
}

test('Home service cards use creation time and show six or three at the existing grid breakpoint', () => {
  const services = Array.from({ length: 8 }, (_, i) => ({ id: 's' + i, name: 'Service ' + i, desc: 'Description ' + i, created_at: `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00Z`, updated_at: i ? '2026-01-01' : '2030-01-01' }));
  const content = { projects: [], services };
  const wide = publicHome(content, false), compact = publicHome(content, true);
  assert.deepEqual([...wide.serviceHtml.matchAll(/<h3>([^<]+)<\/h3>/g)].map(x => x[1]), ['Service 7', 'Service 6', 'Service 5', 'Service 4', 'Service 3', 'Service 2']);
  assert.deepEqual([...compact.serviceHtml.matchAll(/<h3>([^<]+)<\/h3>/g)].map(x => x[1]), ['Service 7', 'Service 6', 'Service 5']);
  assert.equal((publicHome({ projects: [], services: services.slice(0, 1) }, true).serviceHtml.match(/class="card svc"/g) || []).length, 1);
  assert.equal(publicHome({ projects: [], services: [] }, false).serviceHtml, '');
  assert.match(site, /@media\(max-width:960px\)\{\.grid3\{grid-template-columns:repeat\(2/);
  assert.match(site, /@media\(max-width:620px\)\{\.grid3\{grid-template-columns:minmax\(0,1fr\)/);
  assert.match(site, /TMQ\.addEventListener\('change', drawHomeServices\)/);
});

test('isolated dashboard CRUD is reflected by Home project and service content on refresh', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'saintra-home-catalogue-')), db = openDb(':memory:');
  migrate(db); bootstrap(db, { adminUser: 'admin', adminPass: 'test-password-123', seed: { projects: [], services: [], content: {} } });
  const server = createServer(createApp({ db, config: { jwtSecret: 'x'.repeat(40), uploadDir: dir } }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'test-password-123' }) });
    assert.equal(login.status, 200); const token = (await login.json()).token;
    const api = async (method, path, body) => {
      const r = await fetch(base + path, { method, headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      assert.equal(r.status, 200, method + ' ' + path); return r.json();
    };
    const project = (await api('POST', '/api/admin/projects', { name: 'مشروع أول', name_en: 'First project', desc: 'وصف أول', status: 'dev', cat: 'trade' })).item;
    const ids = [];
    for (let i = 0; i < 7; i++) {
      ids.push((await api('POST', '/api/admin/services', { name: 'خدمة ' + i, name_en: 'Service ' + i, desc: 'وصف ' + i, desc_en: 'Description ' + i })).item.id);
      await new Promise(resolve => setTimeout(resolve, 12));
    }
    const snapshot = () => api('GET', '/api/content');
    let content = await snapshot(), wide = publicHome(content, false), compact = publicHome(content, true);
    assert.match(wide.projectHtml, /مشروع أول/); assert.match(wide.projectHtml, /وصف أول/);
    assert.match(wide.serviceHtml, /خدمة 6/); assert.doesNotMatch(wide.serviceHtml, /خدمة 0/);
    assert.match(compact.serviceHtml, /خدمة 6/); assert.doesNotMatch(compact.serviceHtml, /خدمة 3/);
    assert.equal(content.i18n['خدمة 6'], 'Service 6'); assert.equal(content.i18n['وصف 6'], 'Description 6');
    const created = content.services.find(s => s.id === ids[6]).created_at; assert.ok(!Number.isNaN(Date.parse(created)));
    const script = await (await fetch(base + '/content.js')).text(), exported = { window: {} }; vm.runInNewContext(script, exported);
    assert.equal(exported.window.SAINTRA_CONTENT.services.find(s => s.id === ids[6]).created_at, created);
    const publicServices = await api('GET', '/api/services'); assert.equal(Object.hasOwn(publicServices.items.find(s => s.id === ids[6]), 'created_at'), false);
    await api('PUT', '/api/admin/projects/' + project.id, { name: 'مشروع معدل', name_en: 'Updated project', desc: 'وصف معدل', status: 'dev', cat: 'trade' });
    await api('PUT', '/api/admin/services/' + ids[6], { name: 'خدمة معدلة', name_en: 'Updated service', desc: 'وصف معدل', desc_en: 'Updated description' });
    content = await snapshot(); wide = publicHome(content, false);
    assert.equal(content.services.find(s => s.id === ids[6]).created_at, created);
    assert.match(wide.projectHtml, /مشروع معدل/); assert.doesNotMatch(wide.projectHtml, /مشروع أول/);
    assert.match(wide.serviceHtml, /خدمة معدلة/); assert.doesNotMatch(wide.serviceHtml, /خدمة 6/);
    assert.equal(content.i18n['خدمة معدلة'], 'Updated service');
    await api('DELETE', '/api/admin/projects/' + project.id); await api('DELETE', '/api/admin/services/' + ids[6]);
    content = await snapshot(); wide = publicHome(content, false); compact = publicHome(content, true);
    assert.equal(wide.projectHtml, ''); assert.doesNotMatch(wide.serviceHtml, /خدمة معدلة/);
    assert.match(wide.serviceHtml, /خدمة 0/); assert.match(compact.serviceHtml, /خدمة 3/);
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); rmSync(dir, { recursive: true, force: true }); }
});
