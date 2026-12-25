import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
process.env.NODE_ENV='test';process.env.DATABASE_URL='postgres://unused/department_requests_activity_test';
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{signIn}=await import('./hrClient.js');
const {requestAttachmentDeps}=await import('../src/routes/departmentRequests.js');
const {createAttachmentStore}=await import('../src/services/attachmentStore.js');
const {default:request}=await import('supertest');
const password='Synthetic-activity-pass-456',base='/api/requests',inbox=base+'/inbox';
const reply=async(p,status=200)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
const files=new Map();let uploads=0,downloads=0,deleted=0;
const originalStore=requestAttachmentDeps.store;
requestAttachmentDeps.store={
 async upload(file){const id='synthetic-'+(++uploads);files.set(id,file.bytes);return id;},
 async download(id){downloads++;return files.get(id);},
 async delete(id){deleted++;files.delete(id);}
};
let admin,owner,officer,reader,other,ownerEmployee,officerEmployee,depA,depB,grant,target,outside,attachment,firstCursor;
const ownPath=()=>base+'/'+target.id, inboxPath=()=>inbox+'/'+target.id;
const unread=c=>reply(c.get(base+'/unread-count'));
const getOwn=()=>reply(owner.get(ownPath()));
const getInbox=c=>reply(c.get(inboxPath()));
const mark=(c,path,id)=>reply(c.post(path+'/read').send({activityId:id}),204);
const pdf=Buffer.from('%PDF-1.4\nsynthetic document\n%%EOF');
const fileBody={fileName:'Synthetic request.pdf',fileBase64:pdf.toString('base64')};
before(async()=>{
 const dir=new URL('../../database/migrations/',import.meta.url);
 for(const f of (await fs.readdir(dir)).filter(f=>f.endsWith('.sql')&&f<'056_').sort())await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 await seedAdmin({username:'root',password});admin=await signIn(app,{username:'root',password});
 const shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Activity QA','08:00','17:00') RETURNING id")).rows[0].id;
 depA=await reply(admin.post('/api/departments').send({name:'QA Origin'}),201);depB=await reply(admin.post('/api/departments').send({name:'QA Receiver'}),201);
 const person=async n=>reply(admin.post('/api/employees').send({gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Test',username:'activity'+n,employeeCode:'ACT-'+n,fullName:'Synthetic activity employee '+n,startDate:'2020-01-01',password,shiftId:Number(shift),departmentId:depA.id}),201);
 ownerEmployee=await person(1);officerEmployee=await person(2);const readerEmployee=await person(3),otherEmployee=await person(4);
 for(const e of [ownerEmployee,officerEmployee,readerEmployee,otherEmployee])await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
 const role=async(name,activities)=>reply(admin.post('/api/custom-access/roles').send({name,activities}),201);
 const manager=await role('Request activity manager',['requests.inbox.manage']),viewer=await role('Request activity viewer',['requests.inbox.read']);
 const assign=(e,r)=>reply(admin.post('/api/custom-access/employees/'+e.id+'/custom-grants').send({roleId:r.id,scopeType:'departments',departmentIds:[depB.id],employeeIds:[]}),201);
 grant=await assign(officerEmployee,manager);await assign(readerEmployee,viewer);
 // Existing request before migration must receive a backfilled status activity.
 const {rows:[old]}=await q(`INSERT INTO department_requests(requester_user_id,department_id,subject,description,updated_by_user_id)
   VALUES($1,$2,'Existing request','Private description',$1) RETURNING id`,[ownerEmployee.userId,depB.id]);
 await db.exec(await fs.readFile(new URL('056_department_request_activity.sql',dir),'utf8'));
 const login=e=>signIn(app,{username:e.username,password});
 owner=await login(ownerEmployee);officer=await login(officerEmployee);reader=await login(readerEmployee);other=await login(otherEmployee);
 target=await reply(owner.get(base+'/'+old.id));
 outside=await reply(other.post(base).send({departmentId:depA.id,subject:'Outside scope',description:'Private outside'}),201);
});
after(async()=>{requestAttachmentDeps.store=originalStore;await db.close();});

test('migration backfills status activity; unread requests are scoped, personal and not double counted',async()=>{
 assert.ok(target.latestActivityId>0);assert.deepEqual(target.comments,[]);assert.deepEqual(target.attachments,[]);
 await reply(request(app).get(base+'/unread-count'),401);
 assert.deepEqual(await unread(owner),{mine:0,inbox:0,total:0});
 assert.deepEqual(await unread(officer),{mine:0,inbox:1,total:1});
 assert.deepEqual(await unread(reader),{mine:0,inbox:1,total:1});
 assert.deepEqual(await unread(other),{mine:0,inbox:0,total:0});
 assert.equal((await reply(officer.get(inbox+'?unreadOnly=true'))).items[0].unread,true);
 firstCursor=(await getInbox(officer)).latestActivityId;
 await mark(officer,inboxPath(),firstCursor);
 assert.equal((await unread(officer)).total,0);assert.equal((await unread(reader)).total,1);
 assert.equal((await reply(officer.get(inbox+'?unreadOnly=true'))).total,0);
 await reply(officer.post(inboxPath()+'/read').send({activityId:outside.latestActivityId}),404);
 await reply(officer.post(ownPath()+'/read').send({activityId:firstCursor}),404);
 await reply(other.post(ownPath()+'/read').send({activityId:firstCursor}),404);
 const self=await reply(officer.post(base).send({departmentId:depB.id,subject:'Officer own',description:'Own'}),201);
 assert.equal((await unread(officer)).total,0);
 assert.equal((await reply(officer.get(inbox))).items.find(r=>r.id===self.id).unread,false);
 await reply(officer.post(inbox+'/'+self.id+'/comments').send({comment:'Wrong view'}),403);
});

test('comments are shared only by scoped participants, with immutable author and private audit metadata',async()=>{
 assert.equal((await getOwn()).canCommunicate,true);assert.equal((await getInbox(officer)).canCommunicate,true);assert.equal((await getInbox(reader)).canCommunicate,false);
 await reply(reader.post(inboxPath()+'/comments').send({comment:'Reader write'}),403);
 await reply(officer.post(inbox+'/'+outside.id+'/comments').send({comment:'Outside'}),404);
 await reply(other.post(ownPath()+'/comments').send({comment:'Not mine'}),404);
 await reply(officer.post(ownPath()+'/comments').send({comment:'Wrong view'}),404);
 await reply(owner.post(ownPath()+'/comments').send({comment:' '}),400);
 await reply(owner.post(ownPath()+'/comments').send({comment:'x'.repeat(2001)}),400);
 await reply(owner.post(ownPath()+'/comments').send({comment:'Secret employee note',actorUserId:999,kind:'status'}),201);
 assert.equal((await unread(owner)).total,0);assert.equal((await unread(officer)).total,1);
 await mark(officer,inboxPath(),firstCursor);assert.equal((await unread(officer)).total,1,'stale cursor cannot mark new message');
 const posted=await getInbox(officer);
 assert.equal(posted.comments[0].actorName,ownerEmployee.fullName);assert.equal(posted.comments[0].comment,'Secret employee note');
 await mark(officer,inboxPath(),posted.latestActivityId);
 assert.equal((await unread(officer)).total,0);
 await mark(officer,inboxPath(),firstCursor);assert.equal((await unread(officer)).total,0,'old cursor cannot regress');
 await reply(officer.post(inboxPath()+'/comments').send({comment:'Private officer response'}),201);
 const r=await getOwn();assert.equal(r.comments[1].actorName,officerEmployee.fullName);assert.equal(r.version,1);
 assert.equal((await unread(owner)).mine,1);assert.equal((await unread(officer)).mine,0);
 assert.deepEqual((await getInbox(reader)).comments,r.comments);
 assert.equal((await reply(owner.get(base+'?unreadOnly=true'))).total,1);
 await mark(owner,ownPath(),r.latestActivityId);assert.equal((await unread(owner)).total,0);
 await assert.rejects(q('UPDATE department_request_activity SET comment=$1 WHERE id=$2',['changed',r.comments[0].id]));
 const audit=(await q("SELECT details FROM audit_logs WHERE action='department_request.comment'")).rows;
 assert.equal(audit.length,2);assert.ok(!JSON.stringify(audit).includes('Secret employee note'));assert.ok(!JSON.stringify(audit).includes('Private officer response'));
});

test('private documents validate before storage, allow scoped downloads and never expose object IDs',async()=>{
 await reply(reader.post(inboxPath()+'/attachments').send(fileBody),403);
 await reply(other.post(ownPath()+'/attachments').send(fileBody),404);
 await reply(officer.post(inbox+'/'+outside.id+'/attachments').send(fileBody),404);
 await reply(owner.post(ownPath()+'/attachments').send({...fileBody,fileName:'../secret.pdf'}),400);
 await reply(owner.post(ownPath()+'/attachments').send({...fileBody,fileName:'script.html'}),400);
 await reply(owner.post(ownPath()+'/attachments').send({...fileBody,fileBase64:Buffer.from('Not a PDF').toString('base64')}),400);
 assert.equal(uploads,0);
 attachment=await reply(owner.post(ownPath()+'/attachments').send(fileBody),201);
 const detail=await getInbox(reader);
 assert.equal(detail.attachments[0].fileName,fileBody.fileName);assert.equal(detail.attachments[0].byteSize,pdf.length);
 assert.equal(detail.attachments[0].actorName,ownerEmployee.fullName);assert.ok(!JSON.stringify(detail).includes('synthetic-1'));
 const url='/attachments/'+attachment.id+'/download';
 for(const [client,path] of [[owner,ownPath()],[officer,inboxPath()],[reader,inboxPath()]]){
   const r=await client.get(path+url);assert.equal(r.status,200);assert.equal(r.headers['cache-control'],'no-store');
   assert.equal(r.headers['content-type'],'application/pdf');assert.match(r.headers['content-disposition'],/^attachment;/);
   assert.equal(r.headers['x-content-type-options'],'nosniff');
   assert.deepEqual(r.body,pdf);
 }
 const before=downloads;
 await reply(other.get(ownPath()+url),404);await reply(officer.get(ownPath()+url),404);
 await reply(officer.get(inbox+'/'+outside.id+url),404);
 await reply(other.get(base+'/'+outside.id+url),404);
 await reply(owner.get(ownPath()+'/attachments/'+firstCursor+'/download'),404);
 assert.equal(downloads,before);
 const data=(await q("SELECT details FROM audit_logs WHERE action='department_request.attachment'")).rows;
 assert.ok(!JSON.stringify(data).includes(fileBody.fileName));assert.ok(!JSON.stringify(data).includes(fileBody.fileBase64));
 // Large (over the normal JSON limit) valid request attachments reach the guarded parser.
 const large=Buffer.concat([Buffer.from('%PDF-1.4\n'),Buffer.alloc(120*1024,65)]);
 await reply(officer.post(inboxPath()+'/attachments').send({fileName:'More.pdf',fileBase64:large.toString('base64')}),201);
 assert.equal((await getOwn()).attachments.length,2);
 assert.equal((await unread(owner)).total,1);
});

test('audit failure rolls back a comment or document and removes uploaded private bytes',async()=>{
 const before=(await getOwn()).latestActivityId,stored=files.size;
 await db.exec(`CREATE FUNCTION request_activity_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
   IF NEW.action IN ('department_request.comment','department_request.attachment') THEN RAISE EXCEPTION 'Synthetic audit failure'; END IF;
   RETURN NEW; END; $$;
   CREATE TRIGGER request_activity_audit_failure BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION request_activity_audit_failure();`);
 try{
  await reply(owner.post(ownPath()+'/comments').send({comment:'Must roll back'}),500);
  await reply(owner.post(ownPath()+'/attachments').send(fileBody),500);
  assert.equal((await getOwn()).latestActivityId,before);assert.equal(files.size,stored);assert.equal(deleted,1);
 }finally{await db.exec('DROP TRIGGER request_activity_audit_failure ON audit_logs; DROP FUNCTION request_activity_audit_failure();');}
});

test('status changes notify the owner; closed records remain readable but no longer accept communication',async()=>{
 await mark(owner,ownPath(),(await getOwn()).latestActivityId);
 assert.equal((await unread(owner)).total,0);
 const accepted=await reply(officer.post(inboxPath()+'/accept').send({version:1,note:'Accepted'}));
 assert.equal((await unread(owner)).total,1);
 const started=await reply(officer.post(inboxPath()+'/start').send({version:accepted.version}));
 const completed=await reply(officer.post(inboxPath()+'/complete').send({version:started.version}));
 assert.equal(completed.canCommunicate,false);assert.equal(completed.comments.length,2);assert.equal(completed.attachments.length,2);
 const r=await getOwn();assert.equal(r.canCommunicate,false);assert.equal(r.history.length,4);
 await reply(owner.post(ownPath()+'/comments').send({comment:'Too late'}),409);
 await reply(officer.post(inboxPath()+'/attachments').send(fileBody),409);
 await assert.rejects(q("INSERT INTO department_request_activity(request_id,actor_user_id,kind,comment) VALUES($1,$2,'comment','closed')",[target.id,ownerEmployee.userId]),e=>e.code==='23514');
 assert.equal((await owner.get(ownPath()+'/attachments/'+attachment.id+'/download')).status,200);
 await mark(owner,ownPath(),r.latestActivityId);assert.equal((await unread(owner)).total,0);
});

test('revocation immediately removes inbox communication, download and notification visibility',async()=>{
 assert.ok((await unread(reader)).inbox>0);
 await reply(admin.post('/api/custom-access/employees/'+officerEmployee.id+'/custom-grants/'+grant.id+'/revoke').send({reason:'QA revocation'}),204);
 assert.equal((await unread(officer)).inbox,0);
 await reply(officer.get(inboxPath()),403);
 await reply(officer.get(inboxPath()+'/attachments/'+attachment.id+'/download'),403);
 await reply(officer.post(inboxPath()+'/read').send({activityId:firstCursor}),403);
 assert.equal((await getOwn()).attachments.length,2);
 // The storage factory rejects IDs from the other namespace before accessing the SDK.
 const store=createAttachmentStore({namespace:'request-files'});
 await assert.rejects(store.download('natra/employee-files/2026/abcdefghijklmnopqrstuvwx.pdf'),/Invalid attachment storage id/);
});
