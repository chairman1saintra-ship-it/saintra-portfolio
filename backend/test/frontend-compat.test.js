import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const site = readFileSync(join(root, 'index.html'), 'utf8');
const dashboard = readFileSync(join(root, 'dashboard', 'index.html'), 'utf8');

test('embedded classic scripts parse and static content retains both keys', () => {
  for (const [name, source] of [['site', site], ['dashboard', dashboard]]) {
    for (const match of source.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
      if (/\bsrc=|type="module"/.test(match[1])) continue;
      assert.doesNotThrow(() => new vm.Script(match[2], { filename: name }));
    }
  }
  const context = { window: {} };
  vm.runInNewContext(readFileSync(join(root, 'content.js'), 'utf8'), context);
  assert.equal(context.window.SAINTRA_CONTENT.projects, context.window.SAINTRA_CONTENT.products);
});

test('default portfolio terminology changes without rewriting custom or merchandise text', () => {
  const dict = site.match(/<script>(window\.__I18N=[\s\S]*?)<\/script>/)[1];
  const terms = site.match(/const projectCopy = new Map\(\);[\s\S]*?const projectText = s => [^\n]*/)[0];
  const context = { window: {} };
  vm.runInNewContext(dict + '\n' + terms + '\nthis.projectText = projectText;', context);
  assert.equal(context.projectText('المنتجات'), 'المشاريع');
  assert.equal(context.projectText('Products'), 'Projects');
  assert.equal(context.projectText('منتج · تطبيق جوال'), 'مشروع · تطبيق جوال');
  const merchandise = 'كتالوج رقمي للمنتجات والخدمات النسائية.';
  assert.equal(context.projectText(merchandise), merchandise);
  const custom = 'وصف عميل خاص عن المنتجات المختلفة';
  assert.equal(context.projectText(custom), custom);
});

test('old backups are readable and conflicting lists are kept separately', () => {
  const code = dashboard.match(/const projectConflicts = new WeakSet\(\);\s*const normalizeProjects = d => [^\n]*/)[0];
  const context = {};
  vm.runInNewContext(code + '\nthis.normalizeProjects = normalizeProjects; this.conflicts = projectConflicts;', context);
  const old = { products: [{ id: 'old' }] };
  context.normalizeProjects(old);
  assert.equal(old.projects, old.products);
  const conflict = { products: [{ id: 'old' }], projects: [{ id: 'new' }] };
  context.normalizeProjects(conflict);
  assert.equal(context.conflicts.has(conflict), true);
  assert.equal(conflict.products[0].id, 'old');
  assert.equal(conflict.projects[0].id, 'new');
});

test('dashboard renders default project terminology without changing saved values', () => {
  const seed = JSON.parse(dashboard.match(/const SEED = (.*);/)[1]);
  const terms = dashboard.match(/const projectCopy = new Map\(\);[\s\S]*?const projectText = s => [^\n]*/)[0];
  const context = { DICT: seed.dict };
  vm.runInNewContext(terms + '\nthis.projectText = projectText;', context);
  assert.equal(context.projectText('المنتجات'), 'المشاريع');
  assert.equal(context.projectText('Products'), 'Projects');
  assert.equal(context.projectText('وصف عميل خاص عن المنتجات المختلفة'), 'وصف عميل خاص عن المنتجات المختلفة');
});
