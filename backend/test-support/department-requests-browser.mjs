// Optional real-browser regression, using only a disposable embedded database
// and synthetic storage. Build the frontend first. See DEPARTMENT_REQUESTS.md.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
import ExcelJS from 'exceljs';

process.env.NODE_ENV='test';
process.env.DATABASE_URL='postgres://unused/department_requests_browser_test';
process.env.COOKIE_SAMESITE='lax';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const db=new PGlite({extensions:{btree_gist}});
const {pool}=await import('../src/db/pool.js');
const q=(sql,args)=>db.query(sql,args);
pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {config}=await import('../src/config.js');
const {createApp}=await import('../src/server.js');
const {seedAdmin}=await import('../src/db/seed.js');
const {signIn}=await import('../tests/hrClient.js');
const {requestAttachmentDeps}=await import('../src/routes/departmentRequests.js');
const files=new Map();
let sequence=0;
requestAttachmentDeps.store={
 async upload(file){const id='browser-fixture-'+(++sequence);files.set(id,file.bytes);return id;},
 async download(id){assert.ok(files.has(id));return files.get(id);},
 async delete(id){files.delete(id);}
};
const apiApp=createApp(),app=createApp({serveFrontend:true});
let tail=Promise.resolve();
// PGlite has one connection; serialize browser API requests to avoid
// interleaving transactions. This test makes no native-concurrency claim.
const server=createServer((req,res)=>{
 if(!req.url.startsWith('/api/'))return app(req,res);
 tail=tail.then(()=>new Promise(resolve=>{res.once('finish',resolve);res.once('close',resolve);app(req,res);}));
});
const artifacts=process.env.REQUESTS_BROWSER_ARTIFACTS||await fs.mkdtemp(path.join(os.tmpdir(),'requests-browser-'));
await fs.mkdir(artifacts,{recursive:true});
const password='Synthetic-Only-Requests-123';
const pdf=Buffer.from('%PDF-1.4\nSynthetic browser fixture\n%%EOF');
const errors=[];
let browser;
const reply=async(p,status=200)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
const visible=l=>l.waitFor({state:'visible',timeout:30000});
const click=(p,name)=>p.getByRole('button',{name,exact:true}).click();
const modal=p=>p.getByRole('dialog');
const inside=(p,name)=>click(modal(p),name);
const dismiss=async p=>{await modal(p).locator('.modal-foot').getByRole('button',{name:'Close',exact:true}).click();await modal(p).waitFor({state:'hidden'});};
const capture=(p,name)=>p.screenshot({path:path.join(artifacts,name+'.png'),fullPage:true});
const tab=(p,name)=>p.getByRole('button',{name:new RegExp('^'+name)}).click();
const downloaded=async(p,action,name)=>{
 const [download]=await Promise.all([p.waitForEvent('download'),action()]);
 const file=path.join(artifacts,name);await download.saveAs(file);
 const bytes=await fs.readFile(file);
 if(name.endsWith('.pdf'))assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
 else{const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(bytes);assert.ok(workbook.worksheets.length>=1);}
 return bytes;
};
const noOverflow=p=>p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1);
try{
 const dir=new URL('../../database/migrations/',import.meta.url);
 for(const f of (await fs.readdir(dir)).filter(n=>n.endsWith('.sql')).sort())await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 const root=await seedAdmin({username:'qa-requests-admin',password});
 const admin=await signIn(apiApp,{username:'qa-requests-admin',password});
 const shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('QA Day','08:00','17:00') RETURNING id")).rows[0].id;
 const origin=await reply(admin.post('/api/departments').send({name:'QA Origin'}),201);
 const receiving=await reply(admin.post('/api/departments').send({name:'QA Receiving'}),201);
 const restricted=await reply(admin.post('/api/departments').send({name:'QA Restricted'}),201);
 async function person(username,code,name,departmentId){
  const e=await reply(admin.post('/api/employees').send({username,employeeCode:code,fullName:name,gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'QA',startDate:'2020-01-01',password,shiftId:Number(shift),departmentId}),201);
  await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);return e;
 }
 const owner=await person('qa-requester','QA-R01','QA Requester',origin.id);
 const handler=await person('qa-handler','QA-R02','QA Handler',origin.id);
 const reader=await person('qa-reader','QA-R03','QA Reader',origin.id);
 const outside=await person('qa-outside','QA-R04','QA Outside',restricted.id);
 const finance=await person('qa-finance','QA-R05','QA Finance',origin.id);
 await q("INSERT INTO access_grants(user_id,access_role,granted_by_user_id) VALUES($1,'finance',$2)",[finance.userId,root.id]);
 async function role(name,activities,employee){
  const r=await reply(admin.post('/api/custom-access/roles').send({name,activities}),201);
  return reply(admin.post('/api/custom-access/employees/'+employee.id+'/custom-grants').send({roleId:r.id,scopeType:'departments',departmentIds:[receiving.id],employeeIds:[]}),201);
 }
 const grant=await role('QA receiving handler',['requests.inbox.manage','audit.hr'],handler);
 await role('QA receiving reader',['requests.inbox.read'],reader);
 const outsideApi=await signIn(apiApp,{username:outside.username,password});
 const secret=await reply(outsideApi.post('/api/requests').send({departmentId:restricted.id,subject:'QA confidential outside request',description:'QA confidential outside details'}),201);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;config.frontendUrl=base;
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
 async function login(username,area='portal'){
  const ctx=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true});
  const page=await ctx.newPage();page.setDefaultTimeout(30000);
  page.on('pageerror',e=>errors.push(username+': '+e.message));
  page.on('response',r=>{if(r.url().includes('/api/')&&r.status()>=500)errors.push(username+': '+r.status()+' '+r.url());});
  await page.goto(base+'/'+area+'/requests');await page.getByLabel('Username').fill(username);
  await page.locator('input[type=password]').fill(password);await click(page,'Sign in');
  await visible(page.getByRole('heading',{name:'Requests',exact:true}));return page;
 }
 async function chooseDepartment(p,id){
  await p.getByLabel('Search departments').fill('QA Receiving');
  await p.getByLabel('Receiving department',{exact:true}).selectOption(String(id));
 }
 const a=await login('qa-requests-admin','hr');
 await tab(a,'Request types');await chooseDepartment(a,receiving.id);await click(a,'Add type');
 await modal(a).getByLabel('Request type name').fill('QA IT support');
 await modal(a).getByLabel('Description',{exact:true}).fill('Synthetic type');await inside(a,'Save');
 await modal(a).waitFor({state:'hidden'});await visible(a.getByRole('row').filter({hasText:'QA IT support'}));
 const type=(await reply(admin.get('/api/requests/types?departmentId='+receiving.id))).items[0];
 console.log('PASS: configurable request type created in management workspace');
 const e=await login(owner.username);
 assert.equal(await e.getByRole('button',{name:/Incoming requests/}).count(),0);
 await click(e,'New request');await chooseDepartment(modal(e),receiving.id);
 await modal(e).getByLabel('Request type',{exact:true}).selectOption(String(type.id));
 await modal(e).getByLabel('Subject').fill('QA equipment request');
 await modal(e).getByLabel('Details').fill('QA private description');
 await modal(e).getByLabel('Priority').selectOption('high');await inside(e,'Submit request');
 await visible(modal(e).getByRole('heading',{name:'QA equipment request'}));
 const code=await modal(e).getByRole('heading',{level:2}).innerText();
 await modal(e).getByLabel('Add comment').fill('QA private comment');await inside(e,'Post comment');
 await visible(modal(e).getByText('QA private comment',{exact:true}));
 await modal(e).getByLabel('Choose attachment').setInputFiles({name:'QA document.pdf',mimeType:'application/pdf',buffer:pdf});
 await inside(e,'Upload');await visible(modal(e).getByText('QA document.pdf',{exact:true}));
 const detail=(await reply(admin.get('/api/requests/inbox?search='+encodeURIComponent(code)))).items[0];
 await capture(e,'01-employee-request');await dismiss(e);
 console.log('PASS: employee submitted a typed request, posted a private comment and uploaded a file');
 const h=await login(handler.username,'hr');
 await visible(h.getByLabel('1 unread requests'));await tab(h,'Incoming requests');
 assert.equal(await h.getByText('QA confidential outside request',{exact:true}).count(),0);
 const open=async(p,search='Search incoming requests')=>{
  await p.getByLabel(search).fill(code);
  await p.getByRole('row').filter({hasText:code}).getByRole('button',{name:'View'}).click();
  await visible(modal(p).getByRole('heading',{name:code,exact:true}));
 };
 await open(h);await visible(modal(h).getByText('QA private comment',{exact:true}));
 const bytes=await downloaded(h,()=>inside(h,'Download QA document.pdf'),'document.pdf');assert.deepEqual(bytes,pdf);
 await inside(h,'Accept');await inside(h,'Confirm acceptance');await visible(modal(h).getByRole('button',{name:'Start processing'}));
 await modal(h).getByLabel('Add comment').fill('QA handler response');await inside(h,'Post comment');
 await visible(modal(h).getByText('QA handler response',{exact:true}));
 await inside(h,'Start processing');await inside(h,'Confirm start');await visible(modal(h).getByRole('button',{name:'Complete request'}));
 await capture(h,'02-in-progress');await inside(h,'Complete request');await inside(h,'Confirm completion');
 await visible(modal(h).getByText('This request is closed. Comments and documents are read-only.'));
 assert.equal(await modal(h).getByLabel('Add comment').count(),0);await dismiss(h);
 console.log('PASS: scoped handler downloaded exact bytes, replied, accepted, started and completed the request');
 const r=await login(reader.username,'hr');await tab(r,'Incoming requests');await open(r);
 assert.equal(await modal(r).getByRole('button',{name:'Accept',exact:true}).count(),0);
 assert.equal(await modal(r).getByLabel('Add comment').count(),0);await dismiss(r);
 assert.equal((await r.request.get(base+'/api/requests/inbox/'+secret.id)).status(),404);
 assert.equal((await r.request.get(base+'/api/audit-history?area=requests')).status(),403);
 assert.equal((await e.request.get(base+'/api/requests/inbox')).status(),403);
 await e.reload();await visible(e.getByRole('heading',{name:'Requests',exact:true}));await open(e,'Search requests');
 await visible(modal(e).getByText('QA handler response',{exact:true}));await dismiss(e);
 const f=await login(finance.username,'finance');await visible(f.getByRole('button',{name:'New request'}));
 console.log('PASS: read-only, owner and Finance workspace visibility and cross-department isolation');
 await visible(h.getByLabel('Audit bottom bar'));await click(h,'Open change log');
 await visible(h.getByRole('heading',{name:'Requests change log'}));
 assert.equal(await h.getByLabel('Audit bottom bar').getByText('QA private comment',{exact:true}).count(),0);
 assert.equal(await h.getByLabel('Audit bottom bar').getByText('Approved by:',{exact:true}).count(),0);
 await click(h.locator('.audit-bottom-log'),'Close change log');
 await h.goto(base+'/hr/reports');await visible(h.getByRole('heading',{name:'Reports',exact:true}));
 await h.getByLabel('Category',{exact:true}).filter({visible:true}).selectOption('Requests');
 await h.getByLabel('Analysis',{exact:true}).selectOption('requests-intelligence');
 await visible(h.getByRole('heading',{name:'Receiving department performance'}));
 await h.getByLabel('Receiving department',{exact:true}).filter({visible:true}).selectOption(String(receiving.id));await click(h,'Apply');
 await visible(h.getByRole('heading',{name:'Receiving department performance'}));await click(h,'Save view');
 await modal(h).getByLabel('View name').fill('QA request analysis');await inside(h,'Save view');await modal(h).waitFor({state:'hidden'});
 const toggle=h.getByRole('button',{name:/Switch to .* theme/});
 if(await h.evaluate(()=>document.documentElement.dataset.theme)==='dark')await toggle.click();
 assert.equal(await h.evaluate(()=>document.documentElement.dataset.theme),'light');await capture(h,'03-bi-day');
 await toggle.click();assert.equal(await h.evaluate(()=>document.documentElement.dataset.theme),'dark');await capture(h,'04-bi-night');
 for(const format of ['pdf','xlsx']){await h.getByLabel('Export format').selectOption(format);await downloaded(h,()=>click(h,'Export analytics'),'analytics.'+format);}
 await click(h,'View request register');await visible(h.getByRole('heading',{name:'Department requests register',exact:true}));
 await visible(h.getByRole('row').filter({hasText:code}));
 assert.equal(await h.getByText('QA private description',{exact:true}).count(),0);
 for(const [format,label] of [['pdf','PDF'],['xlsx','Excel']]){await click(h,'Export');await downloaded(h,()=>click(h,label),'register.'+format);}
 console.log('PASS: scoped audit bar, BI filter/save/drill, day/night and all four browser report downloads');
 await e.setViewportSize({width:390,height:844});await e.goto(base+'/portal/requests');
 await visible(e.getByRole('row').filter({hasText:code}));assert.ok(await noOverflow(e),'employee mobile page overflow');
 await open(e,'Search requests');assert.ok(await noOverflow(e),'employee mobile modal overflow');await capture(e,'05-mobile-detail');await dismiss(e);
 await h.setViewportSize({width:390,height:844});await h.goto(base+'/hr/requests');await visible(h.getByRole('heading',{name:'Requests',exact:true}));
 await tab(h,'Incoming requests');await visible(h.getByRole('row').filter({hasText:code}));assert.ok(await noOverflow(h),'management mobile page overflow');await capture(h,'06-mobile-inbox');
 await reply(admin.post('/api/custom-access/employees/'+handler.id+'/custom-grants/'+grant.id+'/revoke').send({reason:'QA revoke'}),204);
 assert.equal((await h.request.get(base+'/api/requests/inbox/'+detail.id)).status(),403);
 assert.equal((await h.request.get(base+'/api/reports/requests-register/preview')).status(),403);
 for(const table of ['payroll_periods','payroll_entries','payroll_settlements','staff_loans']){
  const {rows:[row]}=await q('SELECT count(*) FROM '+table);assert.equal(Number(row.count),0,table);
 }
 assert.deepEqual(errors,[]);
 console.log('PASS: mobile pages, access revocation, no uncaught browser/API errors, payroll unchanged');
 console.log('Artifacts: '+artifacts);
}catch(error){
 if(browser)for(const [i,ctx] of browser.contexts().entries())for(const page of ctx.pages())await capture(page,'failure-'+i).catch(()=>{});
 throw error;
}finally{
 await browser?.close();await new Promise(resolve=>server.close(resolve));await db.close();
}
