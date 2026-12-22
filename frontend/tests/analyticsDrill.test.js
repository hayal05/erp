import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyticsDrillPatch,restorePreset,lookupOptions} from '../src/pages/analyticsDrill.js';

const scope={departments:[{id:1,name:'Operations'}],cycles:[{id:3,name:'Annual'}],loanTypes:[{id:2,name:'Education'}]};
test('drill narrows only permitted dimension values and month ranges',()=>{
  const filters={fromMonth:'2026-01',toMonth:'2026-06',departmentId:'',comparison:'previous_period',cycleId:''};
  assert.deepEqual(analyticsDrillPatch('department',1,filters,scope),{departmentId:'1'});
  assert.deepEqual(analyticsDrillPatch('cycle',3,filters,scope),{cycleId:'3'});
  assert.deepEqual(analyticsDrillPatch('month','2026-04',filters,scope),{fromMonth:'2026-04',toMonth:'2026-04'});
  for(const [kind,value] of [['department',2],['department','unassigned'],['department',null],['cycle',4],['month','2026-07'],['month','2026-00'],['loanType',2],['status','active']])assert.equal(analyticsDrillPatch(kind,value,filters,scope),null);
  assert.equal(analyticsDrillPatch('department',1,{...filters,departmentId:'1'},scope),null);
  assert.equal(analyticsDrillPatch('month','2026-06',{...filters,fromMonth:'2026-06'},scope),null);
  assert.equal(analyticsDrillPatch('department',1,{fromMonth:'2026-06',toMonth:'2026-06'},scope),null);
  assert.deepEqual(analyticsDrillPatch('loanType',2,{loanTypeId:''},scope),{loanTypeId:'2'});
  assert.deepEqual(analyticsDrillPatch('status','paused',{status:''},scope),{status:'paused'});
});
test('saved filters restore fixed dates without introducing unsupported keys or silently clearing unavailable IDs',()=>{
  const defaults={departmentId:'',fromMonth:'2026-06',toMonth:'2026-12',comparison:'previous_period'};
  assert.deepEqual(restorePreset(defaults,{departmentId:99,fromMonth:'2025-01',toMonth:'2025-03',comparison:'none',cycleId:2}),
    {departmentId:'99',fromMonth:'2025-01',toMonth:'2025-03',comparison:'none'});
  assert.deepEqual(lookupOptions(scope.departments,'99'),[{value:1,label:'Operations'},{value:'99',label:'Unavailable saved selection (ID 99)',disabled:true}]);
  assert.equal(lookupOptions(scope.departments,'1').length,1);
});
