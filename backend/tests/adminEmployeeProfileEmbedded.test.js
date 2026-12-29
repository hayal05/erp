import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
process.env.NODE_ENV='test';process.env.DATABASE_URL='postgres://unused/admin_profile';
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{hashPassword}=await import('../src/services/password.js'),{signIn}=await import('./hrClient.js');
const {default:request}=await import('supertest');
const {attachmentDeps}=await import('../src/routes/employeeAttachments.js');
const {encrypt,preview,dedupe,fingerprint}=await import('../src/services/changeRequests.js');
const {approvalPolicy}=await import('../src/services/approvalPolicy.js');
const files=new Map();let uploaded=0;attachmentDeps.store={upload:async f=>{const id=`private-file-${++uploaded}`;files.set(id,f.bytes);return id;},download:async id=>files.get(id),delete:async id=>files.delete(id)};
const pdf=Buffer.from('%PDF-1.7\nEmployment letter\n%%EOF');
const fileBody=extra=>({direction:'incoming',documentType:'Employment letter',fileName:'Employment letter.pdf',fileBase64:pdf.toString('base64'),...extra});
const password='password-123';let admin,hr,finance,plain,target,legacy,root,hrUserId,legacyAttachmentId,legacyProposalId;
before(async()=>{
 const dir=new URL('../../database/migrations/',import.meta.url);
 for(const f of(await fs.readdir(dir)).filter(f=>f.endsWith('.sql')&&f<'050_').sort())await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 root=(await seedAdmin({username:'root',password})).id;admin=await signIn(app,{username:'root',password});
 const shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Day','08:00','17:00') RETURNING id")).rows[0].id;
 const department=(await q("INSERT INTO departments(name) VALUES('Economics') RETURNING id")).rows[0].id;
 const hash=await hashPassword(password);
 for(const name of ['hr','finance','plain','target','legacy']){
  const u=(await q("INSERT INTO users(username,full_name,password_hash,role,email) VALUES($1,$2,$3,'employee',$4) RETURNING id",[`${name}.profile`,`${name} employee`,hash,`${name}@example.test`])).rows[0].id;
  const e=(await q("INSERT INTO employees(employee_code,user_id,start_date,shift_id,department_id,job_title,gender,date_of_birth,field_of_study,phone,experience_summary,status) VALUES($1,$2,'2020-01-01',$3,$4,'Analyst',$5,$6,$7,$8,$9,$10) RETURNING id",[name,u,shift,department,name==='legacy'?null:'female',name==='legacy'?null:'1995-11-05',name==='legacy'?null:'Economics',name==='legacy'?null:'+251900000000',name==='target'?'Previous work in planning.':'',name==='target'?'inactive':'active'])).rows[0].id;
  if(name==='hr')hrUserId=Number(u);
  if(name==='hr'||name==='finance')await q('INSERT INTO access_grants(user_id,access_role,granted_by_user_id) VALUES($1,$2,$3)',[u,name,root]);
  if(name==='target')target=Number(e);else if(name==='legacy')legacy=Number(e);else{const c=await signIn(app,{username:`${name}.profile`,password});if(name==='hr')hr=c;else if(name==='finance')finance=c;else plain=c;}
 }
 await q('DELETE FROM employee_position_history WHERE employee_id=$1',[target]);
 for(let n=0;n<12;n++)await q("INSERT INTO employee_position_history(employee_id,department_name,position_name,recorded_at,is_baseline) VALUES($1,'Historic department',$2,'2025-01-01T22:30:00Z',$3)",[target,`Role ${n}`,n===0]);
 // Historical stored files and encrypted pending proposals use the old shape.
 files.set('legacy-stored-file',pdf);
 legacyAttachmentId=Number((await q(`INSERT INTO employee_attachments(employee_id,direction,file_name,mime_type,byte_size,storage_id,uploaded_by)
  VALUES($1,'incoming','Old file.pdf','application/pdf',$2,'legacy-stored-file',$3) RETURNING id`,[legacy,pdf.length,root])).rows[0].id);
 const path=`/api/employees/${legacy}/attachments`,body={direction:'outgoing',fileName:'Old proposed document.pdf',fileBase64:pdf.toString('base64'),byteSize:pdf.length,mimeType:'application/pdf'};
 const policy=approvalPolicy('POST',path);
 legacyProposalId=Number((await q(`INSERT INTO change_requests(requester_id,department,permission,method,path,payload_cipher,payload_preview,fingerprint,dedupe_key)
  VALUES($1,$2,$3,'POST',$4,$5,$6,$7,$8) RETURNING id`,[hrUserId,policy.department,policy.permission,path,encrypt(body),preview(body),await fingerprint({query:q},policy,body),dedupe('POST',path,body)])).rows[0].id);
 await db.exec(await fs.readFile(new URL('050_attachment_document_types.sql',dir),'utf8'));
 await db.exec(await fs.readFile(new URL('057_employee_profile_photos.sql',dir),'utf8'));
 
});
after(()=>db.close());
test('existing attachments and old pending approvals keep their bytes and show an unspecified document type',async()=>{
 const path=`/api/employees/${legacy}/attachments`;
 const stored=(await finance.get(path+'?direction=incoming')).body.items[0];
 assert.equal(stored.id,legacyAttachmentId);assert.equal(stored.documentType,null);
 assert.deepEqual((await finance.get(path+'/'+legacyAttachmentId+'/download')).body,pdf);
 const preview=await admin.get(`/api/change-requests/${legacyProposalId}/attachment`);assert.equal(preview.status,200);assert.deepEqual(preview.body,pdf);
 const approved=await admin.post(`/api/change-requests/${legacyProposalId}/approve`).send({});assert.equal(approved.status,200,JSON.stringify(approved.body));
 const old=(await finance.get(path+'?direction=outgoing')).body.items[0];assert.equal(old.documentType,null);assert.equal(old.fileName,'Old proposed document.pdf');
 assert.deepEqual((await finance.get(path+'/'+old.id+'/download')).body,pdf);
 await assert.rejects(q("UPDATE employee_attachments SET document_type=' ' WHERE id=$1",[old.id]),{code:'23514'});
});
test('HR, Finance and Admin can read an inactive employee profile without credentials or salary data',async()=>{
 for(const client of [admin,hr,finance]){
  const r=await client.get(`/api/employees/${target}/profile?pageSize=10`);assert.equal(r.status,200,JSON.stringify(r.body));
  assert.equal(r.headers['cache-control'],'no-store');
  for(const [field,value] of Object.entries({fullName:'target employee',username:'target.profile',gender:'female',dateOfBirth:'1995-11-05',fieldOfStudy:'Economics',phone:'+251900000000',departmentName:'Economics',jobTitle:'Analyst',shiftName:'Day',status:'inactive',experienceSummary:'Previous work in planning.'}))assert.equal(r.body[field],value,field);
  assert.match(r.body.today,/^\d{4}-\d{2}-\d{2}$/);
  assert.equal(r.body.positionHistory.total,12);assert.equal(r.body.positionHistory.items.length,10);
  assert.ok(!/password|hash|salary|token/i.test(JSON.stringify(r.body)));
 }
});
test('profile history is isolated, stable across pages, preserves names and uses company dates',async()=>{
 const first=(await hr.get(`/api/employees/${target}/profile?pageSize=10`)).body;
 const next=(await hr.get(`/api/employees/${target}/profile?page=2&pageSize=10`)).body;
 assert.equal(next.positionHistory.items.length,2);assert.equal(new Set([...first.positionHistory.items,...next.positionHistory.items].map(i=>i.id)).size,12);
 assert.equal(first.positionHistory.items[0].position,'Role 11');assert.equal(first.positionHistory.items[0].department,'Historic department');assert.equal(first.positionHistory.items[0].recordedOn,'2025-01-02');assert.equal(next.positionHistory.items[1].baseline,true);
 const old=(await hr.get(`/api/employees/${legacy}/profile`)).body;assert.equal(old.dateOfBirth,null);assert.equal(old.fieldOfStudy,null);assert.equal(old.experienceSummary,'');assert.equal(old.positionHistory.total,1);
 await q('UPDATE employees SET experience_summary=$2 WHERE id=$1',[target,'Updated employee experience']);
 assert.equal((await hr.get(`/api/employees/${target}/profile`)).body.experienceSummary,'Updated employee experience');
});
test('attachment uploads are private, scoped to employee and direction, paginated, and downloadable by management',async()=>{
 const before=uploaded;
 const incoming=await admin.post(`/api/employees/${target}/attachments`).send(fileBody({documentType:'  Employment confirmation  '}));assert.equal(incoming.status,201,JSON.stringify(incoming.body));assert.equal(incoming.body.documentType,'Employment confirmation');
 const outgoing=await admin.post(`/api/employees/${target}/attachments`).send(fileBody({direction:'outgoing',documentType:'የሥራ ደብዳቤ',fileName:'Response.pdf'}));assert.equal(outgoing.status,201);
 assert.equal(uploaded,before+2);
 const list=await finance.get(`/api/employees/${target}/attachments?direction=incoming&pageSize=1`);assert.equal(list.status,200);assert.equal(list.body.total,1);assert.equal(list.body.items[0].fileName,'Employment letter.pdf');assert.equal(list.body.items[0].documentType,'Employment confirmation');assert.ok(!JSON.stringify(list.body).includes('private-file'));
 const outgoingList=(await finance.get(`/api/employees/${target}/attachments?direction=outgoing`)).body.items[0];assert.equal(outgoingList.fileName,'Response.pdf');assert.equal(outgoingList.documentType,'የሥራ ደብዳቤ');
 const download=await finance.get(`/api/employees/${target}/attachments/${incoming.body.id}/download`);assert.equal(download.status,200);assert.equal(download.headers['content-type'],'application/pdf');assert.ok(download.headers['content-disposition'].startsWith('attachment;'));assert.deepEqual(download.body,pdf);
 assert.equal((await finance.get(`/api/employees/${legacy}/attachments/${incoming.body.id}/download`)).status,404);
 assert.equal((await plain.get(`/api/employees/${target}/attachments?direction=incoming`)).status,403);
 assert.equal((await finance.post(`/api/employees/${target}/attachments`).send(fileBody())).status,403);
 const logs=await hr.get('/api/audit-history?area=employees');assert.ok(logs.body.items.some(i=>i.type==='employee_attachment'));
 const audit=(await q("SELECT details FROM audit_logs WHERE entity_type='employee_attachment' AND entity_id=$1 AND action='employee_attachment.create'",[String(incoming.body.id)])).rows[0];assert.equal(audit.details.documentType,'Employment confirmation');
});
test('HR file proposals retain encrypted content, allow reviewer downloads and publish only after approval',async()=>{
 const before=uploaded;
 const proposed=await hr.post(`/api/employees/${target}/attachments`).send(fileBody({documentType:'Custom approval document',fileName:'Approval letter.pdf'}));assert.equal(proposed.status,202,JSON.stringify(proposed.body));assert.equal(uploaded,before);
 const id=proposed.body.requestId;
 const pending=(await q('SELECT payload_cipher,payload_preview FROM change_requests WHERE id=$1',[id])).rows[0];assert.equal(pending.payload_preview.fileBase64,'[protected]');assert.equal(pending.payload_preview.documentType,'Custom approval document');assert.ok(!pending.payload_cipher.includes(pdf.toString('base64')));
 assert.equal((await finance.get(`/api/employees/${target}/attachments?direction=incoming`)).body.total,1);
 const preview=await admin.get(`/api/change-requests/${id}/attachment`);assert.equal(preview.status,200);assert.deepEqual(preview.body,pdf);
 assert.equal((await hr.get(`/api/change-requests/${id}/attachment`)).status,200);assert.equal((await finance.get(`/api/change-requests/${id}/attachment`)).status,404);
 assert.equal((await hr.post(`/api/change-requests/${id}/approve`).send({})).status,403);
 const approved=await admin.post(`/api/change-requests/${id}/approve`).send({});assert.equal(approved.status,200,JSON.stringify(approved.body));assert.equal(uploaded,before+1);
 const approvedList=(await finance.get(`/api/employees/${target}/attachments?direction=incoming`)).body;assert.equal(approvedList.total,2);assert.equal(approvedList.items[0].documentType,'Custom approval document');
 assert.equal((await admin.get(`/api/change-requests/${id}/attachment`)).status,404);assert.equal((await q('SELECT payload_cipher FROM change_requests WHERE id=$1',[id])).rows[0].payload_cipher,null);
});
test('new documents require a valid custom type before queuing or storing bytes',async()=>{
 const uploads=uploaded,count=(await q('SELECT count(*)::int AS n FROM change_requests')).rows[0].n;
 for(const documentType of [undefined,null,'','   ',42,'x'.repeat(101),'first\nsecond','invalid\u007fvalue']){
  for(const client of [hr,admin]){
   const r=await client.post(`/api/employees/${target}/attachments`).send(fileBody({documentType}));
   assert.equal(r.status,400,JSON.stringify(r.body));assert.ok(r.body.error.details.fields.documentType);
  }
 }
 assert.equal(uploaded,uploads);assert.equal((await q('SELECT count(*)::int AS n FROM change_requests')).rows[0].n,count);
});
test('invalid uploads do not queue or reach storage; withdrawn proposals never publish',async()=>{
 const before=uploaded;
 for(const body of [fileBody({fileName:'x.exe'}),fileBody({fileName:'x.png'}),fileBody({direction:'bad'})])assert.equal((await hr.post(`/api/employees/${target}/attachments`).send(body)).status,400);
 assert.equal((await admin.post('/api/employees/999999/attachments').send(fileBody())).status,404);
 const proposed=await hr.post(`/api/employees/${target}/attachments`).send(fileBody({fileName:'Withdrawn.pdf'}));assert.equal(proposed.status,202);
 assert.equal((await hr.post(`/api/change-requests/${proposed.body.requestId}/cancel`).send({})).status,200);
 assert.equal((await admin.get(`/api/change-requests/${proposed.body.requestId}/attachment`)).status,404);assert.equal(uploaded,before);
});
test('approval rollback removes uploaded objects and leaves the proposal available for retry',async()=>{
 const proposed=await hr.post(`/api/employees/${target}/attachments`).send(fileBody({fileName:'Retry letter.pdf'}));assert.equal(proposed.status,202);
 const before=files.size,count=(await q('SELECT count(*)::int AS n FROM employee_attachments')).rows[0].n;
 await db.exec(`CREATE FUNCTION fail_attachment_approval() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='change.approve' AND NEW.entity_type='employee_attachment' THEN RAISE EXCEPTION 'test rollback'; END IF; RETURN NEW; END; $$; CREATE TRIGGER attachment_failure BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fail_attachment_approval();`);
 assert.equal((await admin.post(`/api/change-requests/${proposed.body.requestId}/approve`).send({})).status,500);
 assert.equal(files.size,before);assert.equal((await q('SELECT count(*)::int AS n FROM employee_attachments')).rows[0].n,count);
 await db.exec('DROP TRIGGER attachment_failure ON audit_logs; DROP FUNCTION fail_attachment_approval();');
 assert.equal((await admin.post(`/api/change-requests/${proposed.body.requestId}/approve`).send({})).status,200);
});
test('authorized document uploads can exceed the ordinary 100 KB JSON cap; storage errors leave no metadata',async()=>{
 const larger=Buffer.concat([pdf,Buffer.alloc(150*1024)]),body=fileBody({fileName:'Large letter.pdf',fileBase64:larger.toString('base64')});
 const path=`/api/employees/${target}/attachments`;
 assert.equal((await request(app).post(path).send(body)).status,401);
 assert.equal((await finance.post(path).send(body)).status,403);
 const saved=await admin.post(path).send(body);assert.equal(saved.status,201,JSON.stringify(saved.body));
 assert.equal((await finance.get(`${path}/${saved.body.id}/download`)).body.length,larger.length);
 const count=(await q('SELECT count(*)::int AS n FROM employee_attachments')).rows[0].n,original=attachmentDeps.store.upload;
 attachmentDeps.store.upload=async()=>{throw new Error('Provider upload failed');};
 try{assert.equal((await admin.post(path).send(fileBody({fileName:'Failed.pdf'}))).status,500);}finally{attachmentDeps.store.upload=original;}
 assert.equal((await q('SELECT count(*)::int AS n FROM employee_attachments')).rows[0].n,count);
});
test('independent incoming and outgoing proposals can both be approved without making each other stale',async()=>{
 const incoming=await hr.post(`/api/employees/${target}/attachments`).send(fileBody({fileName:'Concurrent incoming.pdf'}));
 const outgoing=await hr.post(`/api/employees/${target}/attachments`).send(fileBody({direction:'outgoing',fileName:'Concurrent outgoing.pdf'}));
 assert.equal(incoming.status,202);assert.equal(outgoing.status,202);
 for(const id of [incoming.body.requestId,outgoing.body.requestId]){const approved=await admin.post(`/api/change-requests/${id}/approve`).send({});assert.equal(approved.status,200,JSON.stringify(approved.body));}
});
test('private employee portraits support preview, approved replacement, versioning and isolated access',async()=>{
 const path=`/api/employees/${legacy}/photo`,profilePath=`/api/employees/${legacy}/profile`;
 const first=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAYABgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDzeiiivsT5EKKKKACiiigAooooA//Z','base64'),second=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAYABgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDAooorzzxQooooAKKKKACiiigD/9k=','base64');
 const payload=(bytes,version)=>({fileBase64:bytes.toString('base64'),version});
 const read=async(client,url,bytes)=>{
  const r=await client.get(url);assert.equal(r.status,200,JSON.stringify(r.body));
  assert.equal(r.headers['cache-control'],'no-store');assert.match(r.headers['content-type'],/^image\/jpeg/);
  assert.deepEqual(r.body,bytes);
 };
 assert.equal((await hr.get(profilePath)).body.photoVersion,0);
 assert.equal((await hr.get(path)).status,404);
 assert.equal((await plain.get(path)).status,403);assert.equal((await request(app).get(path)).status,401);
 assert.equal((await finance.put(path).send(payload(first,0))).status,403);
 assert.equal((await admin.put(path).send(payload(Buffer.from('<html>bad</html>'),0))).status,400);
 assert.equal((await admin.put(path).send(payload(first.subarray(0,-2),0))).status,400);
 const oversizedFrame=Buffer.from(first),sof=oversizedFrame.indexOf(Buffer.from([0xff,0xc0]));oversizedFrame.writeUInt16BE(1200,sof+7);
 assert.equal((await admin.put(path).send(payload(oversizedFrame,0))).status,400);
 assert.equal((await admin.put(path).send(payload(Buffer.alloc(200*1024+1),0))).status,413);
 const uploaded=await admin.put(path).send(payload(first,0));assert.equal(uploaded.status,200,JSON.stringify(uploaded.body));assert.equal(uploaded.body.photoVersion,1);
 assert.equal((await admin.get(profilePath)).body.photoVersion,1);
 assert.doesNotMatch(JSON.stringify((await hr.get(profilePath)).body),/fileBase64|content.*base64/);
 await read(hr,path,first);await read(finance,path,first);
 // A read-only grant for a different employee must not reveal this portrait.
 const {rows:[subject]}=await q("SELECT id AS user_id FROM users WHERE username='plain.profile'");
 const {rows:[role]}=await q("INSERT INTO custom_access_roles(name,activities,permissions,created_by,updated_by) VALUES('Scoped portrait viewer',ARRAY['employees.read'],ARRAY['employees.read'],$1,$1) RETURNING id",[root]);
 const {rows:[grant]}=await q("INSERT INTO custom_access_grants(user_id,role_id,scope_type,employee_ids,granted_by) VALUES($1,$2,'employees',$3,$4) RETURNING id",[subject.user_id,role.id,[target],root]);
 try{
  const scoped=await signIn(app,{username:'plain.profile',password});
  assert.equal((await scoped.get(path)).status,404);
  assert.equal((await scoped.get(profilePath)).status,404);
  assert.equal((await scoped.put(path).send(payload(second,1))).status,404);
 }finally{await q("UPDATE custom_access_grants SET revoked_at=now(),revoked_by=$2,revoke_reason='Portrait test complete' WHERE id=$1",[grant.id,root]);}
 // Photo management can be granted without access to edit personal data.
 const photoRole=await admin.post('/api/custom-access/roles').send({name:'Portrait manager',activities:['employees.photos.manage']});
 assert.equal(photoRole.status,201,JSON.stringify(photoRole.body));
 const {rows:[person]}=await q("SELECT e.id FROM employees e JOIN users u ON u.id=e.user_id WHERE u.username='plain.profile'");
 const photoGrant=await admin.post(`/api/custom-access/employees/${person.id}/custom-grants`).send({roleId:photoRole.body.id,scopeType:'employees',employeeIds:[legacy]});
 assert.equal(photoGrant.status,201,JSON.stringify(photoGrant.body));
 try{
  const scoped=await signIn(app,{username:'plain.profile',password});
  const profile=await scoped.get(profilePath);
  assert.equal(profile.status,200);assert.equal(profile.body.canManagePhoto,true);assert.equal(profile.body.canManage,false);
  assert.equal((await scoped.put(`/api/employees/${target}/photo`).send(payload(first,0))).status,404);
  const proposal=await scoped.put(path).send(payload(second,1));
  assert.equal(proposal.status,202,JSON.stringify(proposal.body));
  await read(scoped,`/api/change-requests/${proposal.body.requestId}/photo`,second);
  assert.equal((await scoped.post(`/api/change-requests/${proposal.body.requestId}/cancel`).send({reason:'Test complete'})).status,200);
 }finally{await q("UPDATE custom_access_grants SET revoked_at=now(),revoked_by=$2,revoke_reason='Portrait grant test complete' WHERE id=$1",[photoGrant.body.id,root]);}
 const owner=await signIn(app,{username:'legacy.profile',password});
 assert.equal((await owner.get('/api/profile')).body.photoVersion,1);await read(owner,'/api/profile/photo',first);
 assert.equal((await plain.get('/api/profile/photo?employeeId='+legacy)).status,404);
 assert.equal((await owner.get(`/api/employees/${legacy}/photo`)).status,403);
 assert.equal((await admin.put(path).send(payload(second,0))).status,409);
 const pending=await hr.put(path).send(payload(second,1));assert.equal(pending.status,202,JSON.stringify(pending.body));
 const id=pending.body.requestId,proposal=await admin.get(`/api/change-requests/${id}`);
 assert.equal(proposal.body.payload_preview.fileBase64,'[protected]');assert.ok(!JSON.stringify(proposal.body).includes(second.toString('base64').slice(0,80)));
 await read(admin,`/api/change-requests/${id}/photo`,second);
 assert.equal((await finance.get(`/api/change-requests/${id}/photo`)).status,404);
 await read(hr,path,first);
 const approve=await admin.post(`/api/change-requests/${id}/approve`).send({});assert.equal(approve.status,200,JSON.stringify(approve.body));
 assert.equal((await admin.get(profilePath)).body.photoVersion,2);await read(owner,'/api/profile/photo',second);
 assert.equal((await admin.get(`/api/change-requests/${id}/photo`)).status,404);
 const log=(await q("SELECT details FROM audit_logs WHERE entity_type='employee' AND entity_id=$1 AND action='employee.photo.update' ORDER BY id DESC",[String(legacy)])).rows[0];
 assert.deepEqual(log.details,{byteSize:second.length});
 assert.equal((await q('SELECT count(*)::int n FROM employee_profile_photos WHERE employee_id=$1',[legacy])).rows[0].n,1);
 // Competing proposals against the same portrait version cannot silently replace a newer photo.
 const stale=await hr.put(path).send(payload(first,2));assert.equal(stale.status,202);
 assert.equal((await admin.put(path).send(payload(first,2))).status,200);
 assert.equal((await admin.post(`/api/change-requests/${stale.body.requestId}/approve`).send({})).status,409);
});
test('anonymous, ordinary employees, invalid IDs/pages and locked sessions cannot access admin profiles',async()=>{
 const path=`/api/employees/${target}/profile`;
 assert.equal((await request(app).get(path)).status,401);assert.equal((await plain.get(path)).status,403);
 assert.equal((await hr.get('/api/employees/999999/profile')).status,404);
 for(const url of ['/api/employees/bad/profile',path+'?page=0',path+'?pageSize=101'])assert.equal((await hr.get(url)).status,400,url);
 assert.equal((await hr.post('/api/qr/lock').send({})).status,200);assert.equal((await hr.get(path)).status,423);
});
