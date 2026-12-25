import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
process.env.NODE_ENV='test';process.env.DATABASE_URL='postgres://unused/training';
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{signIn}=await import('./hrClient.js');
const {companyDate}=await import('../src/services/attendance.js');
const {hashPassword}=await import('../src/services/password.js');
const today=companyDate(),addDays=n=>new Date(Date.parse(today)+n*86400000).toISOString().slice(0,10),password='password-123';
let admin,hr,finance,plain,other,scoped,reviewer,dept,otherDept,employee,outsider,root,shift,n=0,call,record,legacyCall,legacyEmpty,legacyRecord,reviewE;
const reply=async(p,status=200)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
// Seed the legacy schema directly; current API responses depend on later
// migrations (notably department codes), which must not run before 039.
async function createLegacyEmployee(hash,departmentId=dept.id){
 const username='train'+(++n),employeeCode='TR-'+n,fullName='Training Employee '+n;
 const {rows:[u]}=await q("INSERT INTO users(username,full_name,password_hash,role) VALUES($1,$2,$3,'employee') RETURNING id",[username,fullName,hash]);
 const {rows:[e]}=await q(`INSERT INTO employees(employee_code,user_id,department_id,shift_id,gender,date_of_birth,field_of_study,start_date)
   VALUES($1,$2,$3,$4,'male','1990-01-01','Test study','2020-01-01') RETURNING id`,[employeeCode,u.id,departmentId,shift]);
 return {id:Number(e.id),userId:Number(u.id),username,employeeCode,fullName};
}
const callData=(overrides={})=>({title:'Leadership workshop',provider:'Learning Center',startOn:today,endOn:today,nominationDeadline:today,status:'open',description:'Targeted training',trainingType:'short_term',employeeIds:[employee.id],...overrides});
const standalone=(employeeId,overrides={})=>({employeeId,title:'External workshop',provider:'Skills Center',startOn:addDays(-4),endOn:addDays(-2),status:'completed',remarks:'Completed successfully',...overrides});
const nominate=(client,employeeId,callId=call.id)=>client.post('/api/training/records').send({employeeId,callId,status:'nominated',remarks:'Selected by HR'});
const editRecord=(client,r,updates)=>client.patch('/api/training/records/'+r.id).send({status:r.status,remarks:r.remarks,version:r.version,...updates});
const getRecords=(client=admin,extra='')=>reply(client.get('/api/training/records?'+extra));
before(async()=>{
 const dir=new URL('../../database/migrations/',import.meta.url),files=(await fs.readdir(dir)).filter(f=>f.endsWith('.sql')).sort();
 for(const f of files.filter(f=>f<'039_'))await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 root=(await seedAdmin({username:'root',password})).id;
 shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Day','08:00','17:00') RETURNING id")).rows[0].id;
 const {rows:departments}=await q("INSERT INTO departments(name) VALUES('Operations'),('Other') RETURNING id,name");
 dept={...departments[0],id:Number(departments[0].id)};otherDept={...departments[1],id:Number(departments[1].id)};
 const hash=await hashPassword(password);
 employee=await createLegacyEmployee(hash);outsider=await createLegacyEmployee(hash,otherDept.id);
 const hrE=await createLegacyEmployee(hash),financeE=await createLegacyEmployee(hash),scopedE=await createLegacyEmployee(hash);reviewE=await createLegacyEmployee(hash);
 for(const e of [employee,outsider,hrE,financeE,scopedE,reviewE])await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
 for(const [e,role] of [[hrE,'hr'],[financeE,'finance']])await q('INSERT INTO access_grants(user_id,access_role,granted_by_user_id) VALUES($1,$2,$3)',[e.userId,role,root]);
 const {rows:[legacy]}=await q(`INSERT INTO training_calls(title,provider,start_on,end_on,nomination_deadline,status,published_at)
 VALUES('Legacy nominated','Old provider',$1,$1,$1,'open',now()) RETURNING id`,[today]);legacyCall=Number(legacy.id);
 const {rows:[empty]}=await q(`INSERT INTO training_calls(title,provider,start_on,end_on,nomination_deadline,status,published_at)
 VALUES('Legacy global','Old provider',$1,$1,$1,'open',now()) RETURNING id`,[today]);legacyEmpty=Number(empty.id);
 const {rows:[initial]}=await q(`INSERT INTO training_records(call_id,employee_id,title,provider,start_on,end_on,status,remarks)
 VALUES($1,$2,'Legacy nominated','Old provider',$3,$3,'nominated','Keep legacy record') RETURNING id`,[legacyCall,reviewE.id,today]);legacyRecord=Number(initial.id);
 for(const f of files.filter(f=>f>='039_'))await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 admin=await signIn(app,{username:'root',password});
 const role=await reply(admin.post('/api/custom-access/roles').send({name:'Scoped training',activities:['training.records.manage','changes.hr.approve']}),201);
 for(const e of [scopedE,reviewE])await reply(admin.post('/api/custom-access/employees/'+e.id+'/custom-grants').send({roleId:role.id,scopeType:'departments',departmentIds:[dept.id],employeeIds:[]}),201);
 [plain,other,hr,finance,scoped,reviewer]=await Promise.all([employee,outsider,hrE,financeE,scopedE,reviewE].map(e=>signIn(app,{username:e.username,password})));
});
after(()=>db.close());
const myCalls=client=>reply(client.get('/api/training/my-calls'));
const callRows=(client=admin,extra='')=>reply(client.get('/api/training/calls?'+extra));
const getCallRecord=async(id,employeeId)=>(await getRecords(admin,'callId='+id+'&employeeId='+employeeId)).items[0];
const updateCall=(client,r,overrides={})=>client.put('/api/training/calls/'+r.id).send({...callData({title:r.title,provider:r.provider,startOn:r.startOn,endOn:r.endOn,nominationDeadline:r.nominationDeadline,description:r.description,status:r.status,trainingType:r.trainingType,employeeIds:r.selectedEmployees.map(e=>e.id),...overrides}),version:r.version});
test('migration restricts legacy calls to prior participants without inventing classification or modifying records',async()=>{
 const old=(await callRows()).items.find(r=>r.id===legacyCall);
 assert.equal(old.trainingType,null);assert.deepEqual(old.selectedEmployees.map(e=>e.id),[reviewE.id]);
 assert.equal((await callRows()).items.find(r=>r.id===legacyEmpty).selectedEmployees.length,0);
 assert.equal((await myCalls(plain)).total,0);assert.equal((await myCalls(other)).total,0);
 const own=await myCalls(reviewer);assert.deepEqual(own.items.map(r=>r.id),[legacyCall]);assert.ok(!('selectedEmployees' in own.items[0]));
 const past=await getCallRecord(legacyCall,reviewE.id);assert.equal(past.id,legacyRecord);assert.equal(past.remarks,'Keep legacy record');assert.equal(past.version,1);
 const corrected=await reply(updateCall(admin,old,{trainingType:'medium_term'}));assert.equal(corrected.trainingType,'medium_term');
 assert.equal((await getCallRecord(legacyCall,reviewE.id)).id,legacyRecord);assert.equal((await getCallRecord(legacyCall,reviewE.id)).trainingType,'medium_term');
});
test('draft and open calls require a valid type, explicit selection; only targeted employees see publication',async()=>{
 const invalid=[{employeeIds:[]},{employeeIds:[employee.id,employee.id]},{employeeIds:[999999]},{trainingType:'arbitrary'},{trainingType:undefined},{employeeIds:undefined},{endOn:addDays(-1)},{nominationDeadline:addDays(-1)}];
 for(const overrides of invalid)assert.ok([400,409].includes((await admin.post('/api/training/calls').send(callData(overrides))).status),JSON.stringify(overrides));
 await reply(admin.post('/api/employees/'+outsider.id+'/suspend').send({}));
 try{assert.equal((await admin.post('/api/training/calls').send(callData({employeeIds:[outsider.id]}))).status,409);}finally{await reply(admin.post('/api/employees/'+outsider.id+'/activate').send({}));other=await signIn(app,{username:outsider.username,password});}
 const draft=await reply(admin.post('/api/training/calls').send(callData({title:'Draft course',status:'draft',trainingType:'long_term'})),201);
 assert.equal((await myCalls(plain)).total,0);assert.equal((await getRecords(admin,'callId='+draft.id)).total,0);
 const proposed=await reply(updateCall(hr,draft,{status:'open'}),202);
 assert.equal((await myCalls(plain)).total,0);assert.equal((await getRecords(admin,'callId='+draft.id)).total,0);
 assert.equal((await hr.post('/api/change-requests/'+proposed.requestId+'/approve').send({})).status,403);
 assert.equal((await finance.get('/api/change-requests/'+proposed.requestId)).status,404);
 assert.ok(!(await reply(finance.get('/api/change-requests'))).items.some(r=>r.id===proposed.requestId));
 assert.equal((await reviewer.post('/api/change-requests/'+proposed.requestId+'/approve').send({})).status,403);
 await reply(admin.post('/api/change-requests/'+proposed.requestId+'/approve').send({}));
 call=(await callRows(admin,'search=Draft course')).items[0];assert.equal(call.status,'open');assert.equal(call.trainingType,'long_term');
 assert.deepEqual(call.selectedEmployees.map(e=>e.id),[employee.id]);
 record=await getCallRecord(call.id,employee.id);assert.equal(record.status,'nominated');assert.equal(record.title,call.title);assert.equal(record.trainingType,'long_term');
 const portal=await myCalls(plain);assert.deepEqual(portal.items.map(r=>r.id),[call.id]);assert.ok(!('selectedEmployees' in portal.items[0]));
 assert.equal((await myCalls(other)).total,0);assert.equal((await callRows(admin,'trainingType=long_term')).total,1);
 assert.equal((await plain.post('/api/training/calls/'+call.id+'/apply').send({})).status,404);
 assert.equal((await plain.get('/api/training/records')).status,403);assert.equal((await finance.get('/api/training/records')).status,403);
 assert.equal((await scoped.post('/api/training/calls').send(callData())).status,403);
 assert.equal((await plain.get('/api/training/employee-options')).status,403);
 const directory=await reply(admin.get('/api/training/employee-options?search='+employee.employeeCode));assert.ok(directory.items.some(r=>r.id===employee.id));assert.ok(!('phone' in directory.items[0]));
});
test('edits add selected nominations, remove visibility, cancel unstarted nominations, preserve completion history and block outsiders',async()=>{
 assert.equal((await nominate(admin,outsider.id)).status,409);assert.equal((await nominate(admin,employee.id)).status,409);
 assert.equal((await updateCall(admin,call,{title:'Changed'})).status,409);
 record=await reply(editRecord(admin,record,{status:'completed',remarks:'Certificate received'}));
 call=await reply(updateCall(admin,call,{employeeIds:[employee.id,outsider.id],trainingType:'medium_term'}));
 let nominee=await getCallRecord(call.id,outsider.id);assert.equal(nominee.status,'nominated');assert.equal((await myCalls(other)).total,1);
 // A scoped manager may read only selected employees in their scope, not the full roster.
 const scopedCall=(await callRows(scoped,'search=Draft course')).items[0];assert.deepEqual(scopedCall.selectedEmployees.map(e=>e.id),[employee.id]);
 assert.equal((await callRows(scoped,'search=Legacy global')).total,0);
 call=await reply(updateCall(admin,call,{employeeIds:[employee.id]}));
 assert.equal((await myCalls(other)).total,0);const cancelled=await getCallRecord(call.id,outsider.id);assert.equal(cancelled.id,nominee.id);assert.equal(cancelled.status,'cancelled');
 assert.equal((await editRecord(admin,cancelled,{status:'nominated'})).status,409);
 call=await reply(updateCall(admin,call,{employeeIds:[outsider.id]}));
 nominee=await getCallRecord(call.id,outsider.id);assert.equal(nominee.id,cancelled.id);assert.equal(nominee.status,'nominated');
 assert.equal((await myCalls(plain)).total,0);assert.equal((await myCalls(other)).total,1);
 const preserved=await getCallRecord(call.id,employee.id);assert.equal(preserved.id,record.id);assert.equal(preserved.status,'completed');assert.equal(preserved.remarks,'Certificate received');
 assert.equal((await reply(plain.get('/api/training/my-records?employeeId='+outsider.id))).items[0].employeeId,employee.id);
 call=await reply(updateCall(admin,call,{status:'closed'}));assert.equal((await myCalls(other)).total,0);
 assert.equal((await reply(editRecord(admin,nominee,{status:'completed'}))).status,'completed');
 assert.equal((await nominate(admin,employee.id)).status,409);
});
test('standalone records and scoped independent approvals remain supported',async()=>{
 const invalid=await admin.post('/api/training/records').send(standalone(employee.id,{startOn:addDays(1),endOn:addDays(2)}));assert.equal(invalid.status,400);
 const queued=await reply(hr.post('/api/training/records').send(standalone(employee.id)),202);
 assert.equal((await getRecords(admin,'search=External')).total,0);
 await reply(admin.post('/api/change-requests/'+queued.requestId+'/approve').send({}));
 const rows=await getRecords(admin,'search=External');assert.equal(rows.total,1);assert.equal(rows.items[0].durationDays,3);assert.equal(rows.items[0].callId,null);
 const past=await reply(admin.post('/api/training/records').send(standalone(outsider.id,{title:'Other workshop'})),201);
 assert.equal((await getRecords(scoped,'search=Other workshop')).total,0);
 assert.equal((await editRecord(scoped,past,{status:'not_completed'})).status,404);
 assert.equal((await scoped.post('/api/training/records').send(standalone(outsider.id))).status,404);
 const history=await reply(admin.get('/api/audit-history?area=training'));assert.ok(history.items.some(r=>r.type==='training_record'));
 const scopeHistory=await reply(scoped.get('/api/audit-history?area=training'));assert.ok(scopeHistory.items.every(r=>r.type==='training_record'&&r.recordId!==String(past.id)));
 const pending=await reply(scoped.post('/api/training/records').send(standalone(employee.id,{title:'Scoped workshop'})),202);
 const inbox=await reply(reviewer.get('/api/change-requests'));assert.ok(inbox.items.some(r=>r.id===pending.requestId&&r.canReview));
 await reply(reviewer.post('/api/change-requests/'+pending.requestId+'/approve').send({}));
 assert.equal((await getRecords(scoped,'search=Scoped workshop')).total,1);
});
test('bulk publication and multiple record updates remain independently approvable; stale selections are refused',async()=>{
 const next=await reply(hr.post('/api/training/calls').send(callData({title:'Multi-participant session',employeeIds:[employee.id,outsider.id],trainingType:'short_term'})),202);
 await reply(admin.post('/api/change-requests/'+next.requestId+'/approve').send({}));
 const nextCall=(await callRows(admin,'search=Multi-participant session')).items[0];
 const {items}=await getRecords(admin,'callId='+nextCall.id);assert.equal(items.length,2);
 assert.ok(items.every(r=>r.status==='nominated'));
 const pending=[];for(const r of items)pending.push(await editRecord(hr,r,{status:'completed',remarks:'Attended'}));
 assert.ok(pending.every(r=>r.status===202),JSON.stringify(pending.map(r=>r.body)));
 for(const r of pending)await reply(admin.post('/api/change-requests/'+r.body.requestId+'/approve').send({}));
 assert.ok((await getRecords(admin,'callId='+nextCall.id)).items.every(r=>r.status==='completed'));
 const stale=await reply(hr.post('/api/training/calls').send(callData({title:'Changed assignment',employeeIds:[outsider.id]})),202);
 await q('UPDATE employees SET department_id=$2 WHERE id=$1',[outsider.id,dept.id]);
 try{const refusal=await admin.post('/api/change-requests/'+stale.requestId+'/approve').send({});assert.equal(refusal.status,409);assert.equal(refusal.body.error.code,'stale_request');}
 finally{await q('UPDATE employees SET department_id=$2 WHERE id=$1',[outsider.id,otherDept.id]);}
 assert.equal((await callRows(admin,'search=Changed assignment')).total,0);
});
