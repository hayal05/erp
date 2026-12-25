import {test} from 'node:test';
import assert from 'node:assert/strict';
import {newRequestForm,parseRequestForm,requestTypeForm,parseRequestTypeForm,requestPriorityTone,requestStatusTone,requestStatusLabel,visibleRequestActions,parseRequestAction,requestActionInfo} from '../src/pages/departmentRequestForm.js';
import {BADGE_TONES} from '../src/components/statusTone.js';
const dept={id:5,name:'IT'},type={id:9,departmentId:5,name:'Repairs',description:'Support',active:true,version:3};
const form={...newRequestForm(),subject:'  Laptop repair ',description:'  Screen damage ',requiredBy:'2026-12-30'};
test('department request form keeps only current destination/type and request fields; General is available',()=>{
 const r=parseRequestForm({...form,requesterUserId:999,status:'completed'},dept,type,'2026-12-25');
 assert.deepEqual(r.body,{departmentId:5,requestTypeId:9,requestTypeVersion:3,subject:'Laptop repair',description:'Screen damage',priority:'normal',requiredBy:'2026-12-30'});
 assert.deepEqual(parseRequestForm({...form,requiredBy:''},dept,null,'2026-12-25').body,
  {...r.body,requestTypeId:null,requestTypeVersion:null,requiredBy:null});
});
test('request fields prevent invalid destination, stale type, dates, empty or overlong content',()=>{
 for(const t of [{...type,active:false},{...type,departmentId:6},{...type,version:0}]){
  const r=parseRequestForm(form,dept,t,'2026-12-25');assert.equal(r.body,null);assert.ok(r.fields.requestTypeId);
 }
 assert.ok(parseRequestForm(form,null,null).fields.departmentId);
 for(const date of ['2026-02-30','2026-12-24','not a date'])assert.ok(parseRequestForm({...form,requiredBy:date},dept,type,'2026-12-25').fields.requiredBy);
 assert.ok(parseRequestForm({...form,subject:' '},dept,type).fields.subject);
 assert.ok(parseRequestForm({...form,description:'x'.repeat(5001)},dept,type).fields.description);
 assert.ok(parseRequestForm({...form,priority:'override'},dept,type).fields.priority);
});
test('request type editor preserves department and version; General cannot be duplicated',()=>{
 assert.deepEqual(parseRequestTypeForm({...requestTypeForm(type),name:' Renamed ',active:false},dept,type).body,
  {name:'Renamed',description:'Support',active:false,version:3});
 assert.deepEqual(parseRequestTypeForm({name:'Stationery',description:'',active:false},dept,null).body,
  {name:'Stationery',description:'',departmentId:5});
 assert.ok(parseRequestTypeForm({name:' GENERAL REQUEST ',description:''},dept,null).fields.name);
 assert.ok(parseRequestTypeForm(requestTypeForm(type),{id:6},type).fields.name);
});
test('request status and priority badges use existing theme tones',()=>{
 for(const x of ['pending','accepted','in_progress','completed','rejected','cancelled'])assert.ok(BADGE_TONES.includes(requestStatusTone(x)));
 for(const x of ['low','normal','high','urgent'])assert.ok(BADGE_TONES.includes(requestPriorityTone(x)));
 assert.equal(requestStatusLabel('in_progress'),'In progress');
 assert.equal(requestPriorityTone('urgent'),'danger');
});

test('visible incoming actions use per-record server permissions and never offer self-handling',()=>{
 const pending={status:'pending',actions:['accept','reject','complete'],canCancel:true};
 assert.deepEqual(visibleRequestActions(pending,true),['accept','reject']);
 assert.deepEqual(visibleRequestActions({...pending,isOwnRequest:true},true),[]);
 assert.deepEqual(visibleRequestActions({...pending,actions:[]},true),[]);
 assert.deepEqual(visibleRequestActions({...pending,actions:['accept','reject'],status:'accepted'},true),[]);
 assert.deepEqual(visibleRequestActions({status:'accepted',actions:['start']},true),['start']);
 assert.deepEqual(visibleRequestActions({status:'in_progress',actions:['complete']},true),['complete']);
 assert.deepEqual(visibleRequestActions({status:'completed',actions:['complete']},true),[]);
 assert.deepEqual(visibleRequestActions(pending,false),['cancel']);
 assert.deepEqual(visibleRequestActions({...pending,status:'accepted'},false),[]);
});
test('request action forms require current version, a rejection reason and bounded note',()=>{
 assert.deepEqual(parseRequestAction('accept',1,'  Ready ').body,{version:1,note:'Ready'});
 assert.deepEqual(parseRequestAction('cancel',2,' Not needed ').body,{version:2,reason:'Not needed'});
 assert.ok(parseRequestAction('reject',1,' ').fields.note);
 assert.ok(parseRequestAction('complete',2,'x'.repeat(2001)).fields.note);
 assert.ok(parseRequestAction('start',0,'').fields.action);
 assert.ok(parseRequestAction('arbitrary',1,'').fields.action);
 assert.ok(parseRequestAction('constructor',1,'').fields.action);
 assert.ok(requestActionInfo.reject.required);
 assert.deepEqual(parseRequestAction('complete',3,'').body,{version:3,note:''});
});
