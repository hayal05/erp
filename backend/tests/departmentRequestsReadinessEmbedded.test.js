import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
import ExcelJS from 'exceljs';
import {signIn} from './hrClient.js';

process.env.NODE_ENV='test';
process.env.DATABASE_URL='postgres://unused/requests_readiness';
const db=new PGlite({extensions:{btree_gist}});
const {pool}=await import('../src/db/pool.js');
const q=async(sql,args)=>args?.length?db.query(sql,args):(await db.exec(sql)).at(-1);
pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js');
const {migrate}=await import('../src/db/migrate.js');
const {seedAdmin}=await import('../src/db/seed.js');
const {hashPassword}=await import('../src/services/password.js');
const {companyDate}=await import('../src/services/attendance.js');
const password='Synthetic-readiness-123';
const req='/api/requests',reports='/api/reports';
let admin,reader,owner,restricted,receiving,ownerRow,hiddenRow;
const check=async(p,status=200)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
const measure=async(label,p)=>{const start=performance.now();const result=await p;console.log(label+': '+Math.round(performance.now()-start)+' ms (embedded serial fixture)');return result;};
before(async()=>{
 const dir=new URL('../../database/migrations/',import.meta.url);
 const migrations=(await fs.readdir(dir)).filter(n=>n.endsWith('.sql')).sort();
 assert.deepEqual(await migrate({log:()=>{}}),migrations);
 assert.deepEqual(await migrate({log:()=>{}}),[],'Migration runner must be idempotent');
 await seedAdmin({username:'readiness-root',password});
 admin=await signIn(app,{username:'readiness-root',password});
 const origin=await check(admin.post('/api/departments').send({name:'Readiness origin'}),201);
 receiving=await check(admin.post('/api/departments').send({name:'Readiness receiving'}),201);
 restricted=await check(admin.post('/api/departments').send({name:'Readiness restricted'}),201);
 const hash=await hashPassword(password);
 // A thousand synthetic employees, 4 requests each; 3,000 requests in
 // the reader's scope and 1,000 outside. Triggers create both journals.
 await q(`INSERT INTO users(username,full_name,password_hash,role)
   SELECT 'readiness-'||lpad(n::text,4,'0'),'Readiness employee '||n,$1,'employee'
   FROM generate_series(1,1000) n`,[hash]);
 await q(`INSERT INTO employees(employee_code,user_id,department_id,shift_id,gender,date_of_birth,field_of_study,start_date)
   SELECT 'QA-'||right(username,4),id,$1,(SELECT id FROM shifts WHERE name='Standard'),'male','1990-01-01','QA','2020-01-01'
   FROM users WHERE username LIKE 'readiness-%' AND role='employee'`,[origin.id]);
 await q(`INSERT INTO department_requests(requester_user_id,department_id,subject,description,priority,updated_by_user_id)
   SELECT u.id,CASE WHEN n<=3 THEN $1::bigint ELSE $2::bigint END,'Synthetic request '||n,'Private synthetic details',
     CASE WHEN n=2 THEN 'high' ELSE 'normal' END,u.id
   FROM users u CROSS JOIN generate_series(1,4) n WHERE u.username LIKE 'readiness-%' AND u.role='employee'`,[receiving.id,restricted.id]);
 const {rows:[staff]}=await q("SELECT e.id FROM employees e JOIN users u ON u.id=e.user_id WHERE u.username='readiness-1000'");
 const role=await check(admin.post('/api/custom-access/roles').send({name:'Readiness scoped reader',activities:['requests.inbox.read']}),201);
 await check(admin.post('/api/custom-access/employees/'+staff.id+'/custom-grants').send({roleId:role.id,scopeType:'departments',departmentIds:[receiving.id],employeeIds:[]}),201);
 reader=await signIn(app,{username:'readiness-1000',password});owner=await signIn(app,{username:'readiness-0001',password});
 const mine=await check(owner.get(req));
 ownerRow=mine.items.find(r=>r.departmentId===receiving.id);
 hiddenRow=mine.items.find(r=>r.departmentId===restricted.id);
},{timeout:120000});
after(()=>db.close());

test('1,000-employee fixture: inbox pagination, unread and owner/receiving boundaries stay exact',async()=>{
 const inbox=await measure('Scoped inbox page',check(reader.get(req+'/inbox?pageSize=20')));
 assert.equal(inbox.total,3000);assert.equal(inbox.summary.pending,3000);assert.equal(inbox.items.length,20);
 assert.ok(inbox.items.every(r=>r.departmentId===receiving.id));
 const next=await check(reader.get(req+'/inbox?page=2&pageSize=20'));
 assert.equal(next.items.length,20);assert.ok(next.items.every(r=>!inbox.items.some(x=>x.id===r.id)));
 const unread=await measure('Scoped unread count',check(reader.get(req+'/unread-count')));
 assert.deepEqual(unread,{mine:0,inbox:2997,total:2997});
 const searched=await check(reader.get(req+'/inbox?search=QA-0001'));
 assert.equal(searched.total,3);
 const chosen=await check(reader.get(req+'/inbox/'+ownerRow.id));
 await check(reader.post(req+'/inbox/'+ownerRow.id+'/read').send({activityId:chosen.latestActivityId}),204);
 assert.equal((await check(reader.get(req+'/unread-count'))).inbox,2996);
 await check(reader.get(req+'/inbox/'+hiddenRow.id),404);
 assert.equal((await check(owner.get(req))).total,4);
 await check(owner.get(req+'/inbox'),403);
 const counts=await q("SELECT (SELECT count(*) FROM employees)::int employees,(SELECT count(*) FROM department_requests)::int requests,(SELECT count(*) FROM department_request_events)::int events,(SELECT count(*) FROM department_request_activity)::int activities");
 assert.deepEqual(counts.rows[0],{employees:1000,requests:4000,events:4000,activities:4000});
});

test('1,000-employee fixture: register, BI and full spreadsheet export reconcile, excluding restricted records and details',async()=>{
 const register=await measure('Scoped register',check(reader.get(reports+'/requests-register/preview?pageSize=20')));
 assert.equal(register.total,3000);assert.equal(register.items.length,20);
 assert.ok(register.items.every(x=>x.receivingDepartment.includes(receiving.name)));
 assert.equal((await check(reader.get(reports+'/requests-register/preview?departmentId='+restricted.id))).total,0);
 const month=companyDate().slice(0,7);
 const bi=await measure('Scoped BI',check(reader.get(reports+'/analytics/requests-intelligence?fromMonth='+month+'&toMonth='+month+'&comparison=none')));
 assert.equal(bi.current.total,3000);assert.equal(bi.current.open,3000);assert.equal(bi.current.averageResponseHours,null);
 assert.equal(bi.departments.length,1);assert.equal(bi.departments[0].departmentId,receiving.id);
 assert.equal(bi.priorities.reduce((sum,r)=>sum+r.total,0),3000);
 const download=await measure('Scoped XLSX export',reader.get(reports+'/requests-register/export.xlsx?pageSize=1').buffer(true).parse((stream,done)=>{
  const chunks=[];stream.on('data',c=>chunks.push(c));stream.on('end',()=>done(null,Buffer.concat(chunks)));stream.on('error',done);
 }));
 assert.equal(download.status,200);
 const book=new ExcelJS.Workbook();await book.xlsx.load(download.body);
 const content=JSON.stringify(book.getWorksheet('Requests').getSheetValues());
 assert.equal((content.match(/Readiness receiving/g)||[]).length,3000);
 assert.ok(!content.includes('Readiness restricted')&&!content.includes('Private synthetic details'));
 assert.equal((await check(admin.get(reports+'/requests-register/preview'))).total,4000);
});
