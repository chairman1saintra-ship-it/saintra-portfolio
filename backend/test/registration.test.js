import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createApp, bootstrap } from '../src/app.js';
import { openDb, migrate } from '../src/db.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('registration fields are bilingual, editable and separate from shared strings', () => {
  const scope = {window:{}};
  vm.runInNewContext(readFileSync(join(root, 'company.js'), 'utf8'),scope);
  const {sections,fields} = scope.window.CompanyInfo;
  const keys = sections.flatMap(s=>s.fields.map(f=>f.k));
  for (const [k,v] of Object.entries(fields)) {
    assert.ok(keys.includes(k));
    if (k !== 'legal:address') assert.ok(v.ar && v.en,k);
  }
  assert.equal(fields['legal:number'].en, '81929');
  assert.ok(keys.includes('certificateImage') && keys.includes('verificationUrl'));
});

test('registration routes, certificate upload, bilingual publication and reset', async t => {
  const db = openDb(); migrate(db);
  const password = randomUUID();
  bootstrap(db,{adminUser:'admin', adminPass:password,seed:{content:{settings:{phone:'+963 900 000 000',email:'hello@saintra.example'}}}});
  const dir = mkdtempSync(join(tmpdir(),'company-'));
  const server = createServer(createApp({db,config:{jwtSecret:randomUUID(),staticDir:root,uploadDir:dir}}));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.close();db.close();rmSync(dir,{recursive:true,force:true});});
  const base = 'http://127.0.0.1:'+server.address().port;
  const get = async path=>(await fetch(base+path)).json();
  for (const path of ['/legal','/dashboard/pages/legal','/registration.js','/company.js','/registration.css','/membership.jpg']) {
    const response = await fetch(base+path);
    assert.equal(response.status,200,path);
    await response.arrayBuffer();
  }
  const asset = await fetch(base + '/registration.js?v=2');
  assert.equal(asset.status, 200); assert.match(await asset.text(), /class="footer-wa"/);
  const old = await get('/api/content');
  assert.equal(old.settings.email,'');assert.equal(old.settings.phone,'');
  const login = await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password})});
  const headers = {Authorization:'Bearer '+(await login.json()).token};
  const save = body=>fetch(base+'/api/admin/content',{method:'PUT',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const upload = base+'/api/admin/certificate';
  assert.equal((await fetch(upload,{method:'POST'})).status,401);
  assert.equal((await save({settings:{verificationUrl:'javascript:void(0)'}})).status,422);
  assert.equal((await save({settings:{certificateImage:'/media/'+randomUUID()}})).status,422);
  const fd = new FormData();
  fd.append('file', new Blob([readFileSync(join(root,'mark.png'))],{type:'image/png'}),'preview.png');
  const response = await fetch(upload,{method:'POST',headers,body:fd});
  assert.equal(response.status,200);
  const {url} = await response.json();
  const settings = {certificateImage:url,verificationUrl:'https://example.org/company',phone:'+905000000000'};
  const texts = {'legal:address':{ar:'عنوان', en:'Address'},'legal:number':{ar:'123',en:'123'}};
  assert.equal((await save({settings,texts})).status,200);
  const content = await get('/api/content');
  assert.equal(content.settings.certificateImage,url);
  assert.equal(content.settings.verificationUrl,settings.verificationUrl);
  assert.equal(content.ar['legal:address'],'عنوان');
  assert.equal(content.i18n['legal:address'],'Address');
  assert.equal(content.i18n['عنوان'],undefined);
  assert.equal((await fetch(base+url)).headers.get('content-type'),'image/png');
  assert.equal((await save({settings:{certificateImage:''}})).status,200);
  assert.equal((await get('/api/content')).settings.certificateImage,'');
});
