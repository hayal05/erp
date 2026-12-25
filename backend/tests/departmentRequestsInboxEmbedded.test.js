import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
process.env.NODE_ENV='test';process.env.DATABASE_URL='postgres://unused/department_requests_inbox_test';
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{signIn}=await import('./hrClient.js');
const {default:request}=await import('supertest');
const password='Synthetic-inbox-pass-456',base='/api/requests',inbox=base+'/inbox';
const reply=async(p,status=200)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
const count=async table=>Number((await q('SELECT count(*) FROM '+table)).rows[0].count);
let root,admin,owner,other,officer,reader,selected,hr,finance,ownerEmployee,otherEmployee,officerEmployee,readerEmployee,
 depA,depB,depC,depEmpty,manageGrant,target,elsewhere,outside,officerOwn,adminOwn,rejectTarget,cancelTarget,rollbackTarget;
const submit=(client,department,subject,priority='normal')=>reply(client.post(base).send({departmentId:department.id,subject,description:'Protected details for '+subject,priority}),201);
const action=(client,r,key,body={})=>client.post(inbox+'/'+r.id+'/'+key).send({version:r.version,...body});
before(async()=>{
 const dir=new URL('../../database/migrations/',import.meta.url);
 for(const f of (await fs.readdir(dir)).filter(f=>f.endsWith('.sql')).sort())await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 root=(await seedAdmin({username:'root',password})).id;admin=await signIn(app,{username:'root',password});
 const shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Inbox QA','08:00','17:00') RETURNING id")).rows[0].id;
 depA=await reply(admin.post('/api/departments').send({name:'QA Origin'}),201);
 depB=await reply(admin.post('/api/departments').send({name:'QA Receiver'}),201);
 depC=await reply(admin.post('/api/departments').send({name:'QA Read only'}),201);
 depEmpty=await reply(admin.post('/api/departments').send({name:'QA Empty inbox'}),201);
 const person=async(n,departmentId)=>reply(admin.post('/api/employees').send({gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Test',username:'inbox'+n,employeeCode:'INBOX-'+n,fullName:'Synthetic inbox employee '+n,startDate:'2020-01-01',password,shiftId:Number(shift),departmentId}),201);
 ownerEmployee=await person(1,depA.id);otherEmployee=await person(2,depB.id);officerEmployee=await person(3,depA.id);readerEmployee=await person(4,depB.id);
 const selectedEmployee=await person(5,depB.id),h=await person(6,depB.id),f=await person(7,depB.id);
 for(const e of [ownerEmployee,otherEmployee,officerEmployee,readerEmployee,selectedEmployee,h,f])await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
 for(const [e,role] of [[h,'hr'],[f,'finance']])await q('INSERT INTO access_grants(user_id,access_role,granted_by_user_id) VALUES($1,$2,$3)',[e.userId,role,root]);
 const makeRole=(name,activities)=>reply(admin.post('/api/custom-access/roles').send({name,activities}),201);
 const manager=await makeRole('Receiver manager',['requests.inbox.manage']);
 const viewer=await makeRole('Receiver viewer',['requests.inbox.read']);
 const mixture=await makeRole('Selected employees only mixture',['requests.inbox.manage','employees.read']);
 const grant=(e,role,scopeType,departmentIds=[],employeeIds=[])=>reply(admin.post('/api/custom-access/employees/'+e.id+'/custom-grants').send({roleId:role.id,scopeType,departmentIds,employeeIds}),201);
 manageGrant=await grant(officerEmployee,manager,'departments',[depB.id]);
 await grant(officerEmployee,viewer,'departments',[depC.id,depEmpty.id]);
 await grant(readerEmployee,viewer,'departments',[depB.id]);
 await grant(selectedEmployee,mixture,'employees',[],[ownerEmployee.id]);
 const login=e=>signIn(app,{username:e.username,password});
 owner=await login(ownerEmployee);other=await login(otherEmployee);officer=await login(officerEmployee);reader=await login(readerEmployee);
 selected=await login(selectedEmployee);hr=await login(h);finance=await login(f);
 target=await submit(owner,depB,'Laptop repair 100%','urgent');
 elsewhere=await submit(other,depC,'Read-only department request');
 outside=await submit(other,depA,'Outside restricted department');
 officerOwn=await submit(officer,depB,'Officer own request');
 adminOwn=await submit(admin,depB,'Admin own request');
 rejectTarget=await submit(owner,depB,'Reject scenario');
 cancelTarget=await submit(owner,depB,'Withdrawal scenario');
 rollbackTarget=await submit(owner,depB,'Rollback scenario');
});
after(()=>db.close());

test('inbox visibility is based only on receiving-department grants, not requester or officer employment department',async()=>{
 await reply(request(app).get(inbox),401);
 for(const c of [owner,other,selected,hr,finance]){
  await reply(c.get(inbox),403);await reply(c.get(inbox+'/'+target.id),403);await reply(action(c,target,'accept'),403);
 }
 // The officer works in Origin but may process requests received by Receiver.
 const data=await reply(officer.get(inbox+'?pageSize=1&view=all&requesterUserId='+otherEmployee.userId));
 assert.equal(data.total,7);assert.equal(data.items.length,1);assert.equal(data.summary.pending,7);
 assert.deepEqual(data.departments.map(d=>d.id).sort(),[depB.id,depC.id,depEmpty.id].sort());
 assert.equal(data.items[0].id,rollbackTarget.id);
 const all=await reply(officer.get(inbox));assert.ok(all.items.every(r=>[depB.id,depC.id].includes(r.departmentId)));
 assert.ok(all.items.every(r=>!Object.hasOwn(r,'description')&&!Object.hasOwn(r,'history')));
 assert.equal((await reply(reader.get(inbox))).total,6);
 assert.equal((await reply(admin.get(inbox))).total,8);
 assert.equal((await reply(officer.get(inbox+'?departmentId='+depA.id))).total,0);
 assert.equal((await reply(officer.get(inbox+'?departmentId='+depEmpty.id))).total,0);
 assert.equal((await reply(officer.get(inbox+'?departmentId='+depC.id))).total,1);
 assert.equal((await reply(officer.get(inbox+'?priority=urgent&status=pending'))).items[0].id,target.id);
 for(const search of [target.requestCode,'100%','Laptop','INBOX-1']){
  const found=await reply(officer.get(inbox+'?search='+encodeURIComponent(search)));
  assert.ok(found.items.some(r=>r.id===target.id));assert.ok(!found.items.some(r=>r.id===outside.id));
 }
 const source=await reply(officer.get(inbox+'?search='+encodeURIComponent(depA.name)));
 assert.ok(source.items.some(r=>r.id===target.id));assert.ok(!source.items.some(r=>r.id===outside.id));
 assert.equal((await reply(officer.get(inbox+'?search='+encodeURIComponent('_')))).total,0);
 assert.equal((await reply(officer.get(base+'?view=inbox'))).total,1);
 assert.equal((await reply(admin.get(base))).total,1);
});

test('participant detail and history respect scoped reads; read-only and self requests never expose handling actions',async()=>{
 const detail=await reply(officer.get(inbox+'/'+target.id));
 assert.deepEqual(detail.actions,['accept','reject']);assert.equal(detail.canCancel,false);assert.equal(detail.isOwnRequest,false);
 assert.equal(detail.requesterName,ownerEmployee.fullName);assert.equal(detail.requesterEmployeeCode,ownerEmployee.employeeCode);assert.equal(detail.requesterDepartmentName,depA.name);
 assert.equal(detail.description,'Protected details for '+target.subject);assert.equal(detail.history.length,1);
 assert.equal(detail.history[0].actorName,ownerEmployee.fullName);assert.equal(detail.history[0].fromStatus,null);assert.equal(detail.history[0].toStatus,'pending');
 assert.match(detail.history[0].occurredOn,/^\d{4}-\d{2}-\d{2}$/);assert.match(detail.history[0].occurredTime,/^\d{2}:\d{2}$/);
 assert.deepEqual((await reply(owner.get(base+'/'+target.id))).history,detail.history);
 assert.deepEqual((await reply(reader.get(inbox+'/'+target.id))).actions,[]);
 assert.deepEqual((await reply(officer.get(inbox+'/'+elsewhere.id))).actions,[]); // C read-only
 const self=await reply(officer.get(inbox+'/'+officerOwn.id));assert.ok(self.isOwnRequest);assert.deepEqual(self.actions,[]);assert.equal(self.canCancel,false);
 assert.deepEqual((await reply(admin.get(inbox+'/'+adminOwn.id))).actions,[]);
 await reply(officer.get(inbox+'/'+outside.id),404);await reply(reader.get(inbox+'/'+elsewhere.id),404);
 await reply(officer.get(base+'/'+target.id),404);await reply(admin.get(base+'/'+target.id),404);
});

test('accept, start and complete require current version, authorized scope and independent actor',async()=>{
 await reply(action(reader,target,'accept'),403);
 await reply(action(officer,elsewhere,'accept'),403); // broader read never widens writes
 await reply(action(officer,outside,'accept'),404);
 await reply(action(officer,officerOwn,'accept'),403);
 await reply(action(admin,adminOwn,'accept'),403);
 await reply(action(officer,target,'start'),409);await reply(action(officer,target,'complete'),409);
 await reply(action(officer,target,'accept',{version:99}),409);
 await reply(action(officer,target,'reject',{note:' '}),400);
 const accepted=await reply(action(officer,target,'accept',{note:'Will repair',actorUserId:root,status:'completed'}));
 assert.equal(accepted.status,'accepted');assert.equal(accepted.version,2);assert.deepEqual(accepted.actions,['start']);
 assert.equal(accepted.history[1].actorName,officerEmployee.fullName);assert.equal(accepted.history[1].note,'Will repair');
 assert.equal((await reply(owner.get(base+'/'+target.id))).canCancel,false);
 await reply(owner.post(base+'/'+target.id+'/cancel').send({version:2}),409);
 await reply(action(officer,target,'accept'),409);await reply(action(officer,accepted,'reject',{note:'No'}),409);
 await reply(action(officer,accepted,'complete'),409);
 const started=await reply(action(officer,accepted,'start',{note:'Working on it'}));
 assert.equal(started.status,'in_progress');assert.equal(started.version,3);assert.deepEqual(started.actions,['complete']);
 const completed=await reply(action(admin,started,'complete',{note:'Verified repair'})); // independent officer, allowed company-wide
 assert.equal(completed.status,'completed');assert.equal(completed.version,4);assert.deepEqual(completed.actions,[]);
 assert.deepEqual(completed.history.map(e=>e.toStatus),['pending','accepted','in_progress','completed']);
 assert.deepEqual(completed.history.map(e=>e.version),[1,2,3,4]);
 assert.deepEqual(completed.history.map(e=>e.note),['','Will repair','Working on it','Verified repair']);
 assert.deepEqual((await reply(owner.get(base+'/'+target.id))).history,completed.history);
 assert.deepEqual((await reply(reader.get(inbox+'/'+target.id))).history,completed.history);
 await reply(action(officer,completed,'complete'),409);await reply(action(officer,completed,'start'),409);
 const audit=(await q("SELECT action,actor_user_id,details FROM audit_logs WHERE entity_type='department_request' AND entity_id=$1 ORDER BY id",[String(target.id)])).rows;
 assert.deepEqual(audit.map(r=>r.action),['department_request.create','department_request.accept','department_request.start','department_request.complete']);
 assert.equal(Number(audit[1].actor_user_id),Number(officerEmployee.userId));
 assert.equal(Number(audit[3].actor_user_id),Number(root));
 assert.ok(!JSON.stringify(audit).includes('Will repair'));assert.ok(!JSON.stringify(audit).includes('Protected details'));
});

test('rejection needs a reason; owner withdrawal is terminal and visible to permitted inbox viewers',async()=>{
 await reply(action(officer,rejectTarget,'reject'),400);
 const rejected=await reply(action(officer,rejectTarget,'reject',{note:'Outside requested scope'}));
 assert.equal(rejected.status,'rejected');assert.equal(rejected.statusNote,'Outside requested scope');assert.deepEqual(rejected.actions,[]);
 const own=await reply(owner.get(base+'/'+rejectTarget.id));assert.equal(own.status,'rejected');assert.equal(own.history.at(-1).note,'Outside requested scope');
 await reply(action(officer,rejected,'accept'),409);await reply(owner.post(base+'/'+rejectTarget.id+'/cancel').send({version:rejected.version}),409);
 const cancelled=await reply(owner.post(base+'/'+cancelTarget.id+'/cancel').send({version:1,reason:'No longer needed'}));
 assert.equal(cancelled.status,'cancelled');
 const incoming=await reply(reader.get(inbox+'/'+cancelTarget.id));assert.equal(incoming.status,'cancelled');assert.equal(incoming.history.at(-1).note,'No longer needed');
 assert.deepEqual(incoming.actions,[]);await reply(action(officer,cancelled,'accept'),409);
 const counts=(await reply(officer.get(inbox))).summary;assert.deepEqual(counts,{total:7,pending:4,inProgress:0,completed:1,rejected:1,cancelled:1});
});

test('processing rolls back status and event if audit insertion fails',async()=>{
 const events=await count('department_request_events');
 await db.exec(`CREATE FUNCTION inbox_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF NEW.action='department_request.accept' THEN RAISE EXCEPTION 'Synthetic audit failure'; END IF;
  RETURN NEW; END; $$;
  CREATE TRIGGER inbox_audit_failure BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION inbox_audit_failure();`);
 try{
  await reply(action(officer,rollbackTarget,'accept',{note:'Must roll back'}),500);
  const r=await reply(reader.get(inbox+'/'+rollbackTarget.id));assert.equal(r.status,'pending');assert.equal(r.version,1);assert.equal(r.history.length,1);
  assert.equal(await count('department_request_events'),events);
 }finally{await db.exec('DROP TRIGGER inbox_audit_failure ON audit_logs; DROP FUNCTION inbox_audit_failure();');}
});

test('grants are reloaded for every request; revoking receiving-department management removes that scope immediately',async()=>{
 await reply(admin.post('/api/custom-access/employees/'+officerEmployee.id+'/custom-grants/'+manageGrant.id+'/revoke').send({reason:'QA reassignment'}),204);
 const rest=await reply(officer.get(inbox));assert.equal(rest.total,1);assert.equal(rest.items[0].id,elsewhere.id);
 assert.deepEqual(rest.departments.map(d=>d.id).sort(),[depC.id,depEmpty.id].sort());
 await reply(officer.get(inbox+'/'+target.id),404);
 await reply(action(officer,rollbackTarget,'accept'),403);
 assert.equal((await reply(officer.get(base+'/'+officerOwn.id))).id,officerOwn.id);
 for(const table of ['payroll_entries','staff_loans','per_diem_requests','change_requests'])assert.equal(await count(table),0);
});
