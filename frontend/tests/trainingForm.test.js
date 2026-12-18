import {test} from 'node:test';
import assert from 'node:assert/strict';
import {callForm,recordForm,calendarDays,durationText,validateTraining,callPayload,recordPayload,toggleSelectedEmployees,trainingTypeLabel} from '../src/pages/trainingForm.js';
import {canOpenPath} from '../src/api/workspaces.js';
const today='2026-12-18',call={id:2,version:3,title:'Leadership',provider:'Training centre',startOn:today,endOn:'2026-12-20',nominationDeadline:today,description:'Management',status:'open',trainingType:'medium_term',selectedEmployees:[{id:7,fullName:'First employee'}]};
test('calendar duration is inclusive and reversed dates are rejected',()=>{
 assert.equal(calendarDays(today,today),1);assert.equal(calendarDays(today,call.endOn),3);assert.equal(calendarDays(call.endOn,today),null);assert.equal(durationText(3),'3 days');
 assert.ok(validateTraining({...callForm(call,today),endOn:'2026-12-17'},today,{call:true}).endOn);
 assert.ok(validateTraining({...callForm(call,today),nominationDeadline:'2026-12-19'},today,{call:true}).nominationDeadline);
 assert.deepEqual(validateTraining(callForm(call,today),today,{call:true}),{});
 assert.equal(callPayload(callForm(call,today),call).version,3);
 assert.deepEqual(callPayload(callForm(call,today),call).employeeIds,[7]);
 assert.ok(validateTraining({...callForm(call,today),selectedEmployees:[]},today,{call:true}).employeeIds);
 assert.ok(validateTraining({...callForm(call,today),trainingType:''},today,{call:true}).trainingType);
 assert.equal(trainingTypeLabel('medium_term'),'Medium term');
});
test('nomination never sends editable course details or claims completion',()=>{
 const f=recordForm(null,call,today);assert.equal(f.status,'nominated');assert.deepEqual(recordPayload(f,{id:7},call,null),{employeeId:7,callId:2,status:'nominated',remarks:''});
 assert.ok(validateTraining({...f,status:'completed'},today).status);
 const record={...call,callId:call.id,status:'completed',remarks:'Attended'};
 assert.deepEqual(recordPayload(recordForm(record,null,today),null,null,record),{status:'completed',remarks:'Attended',version:3});
});
test('HR management navigation is specifically granted; portal is self-service only',()=>{
 const plain={role:'employee',permissions:['self.profile']};
 const manager={...plain,permissions:['training.admin_read'],customGrants:[{permissions:['training.admin_read']}]};
 assert.equal(canOpenPath(plain,'/hr/training'),false);assert.equal(canOpenPath(plain,'/portal/training'),true);
 assert.equal(canOpenPath(manager,'/hr/training'),true);
});

test('employee selection persists across pages and removes by stable ID',()=>{
 const a={id:1,fullName:'First'},b={id:2,fullName:'Second'};
 const selected=toggleSelectedEmployees([a],b);assert.deepEqual(selected,[a,b]);
 assert.deepEqual(toggleSelectedEmployees(selected,{...a,fullName:'Updated'}),[b]);
});
