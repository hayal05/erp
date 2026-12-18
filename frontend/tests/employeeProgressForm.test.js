import {test} from 'node:test';
import assert from 'node:assert/strict';
import {progressForm,progressPayload,validateProgress,assignmentText,PROGRESS_OPTIONS} from '../src/pages/employeeProgressForm.js';
import {canOpenPath} from '../src/api/workspaces.js';
const employee={id:7,departmentId:1,positionId:2,jobGradeId:3,departmentName:'Operations',positionName:'Officer',jobGradeName:'Grade I'};
const position={id:2,requiresJobGrade:true};
test('three classified progress actions default to keeping current salary and require a changed assignment',()=>{
 assert.deepEqual(PROGRESS_OPTIONS.map(o=>o.value),['promotion','demotion','lateral_transfer']);
 const form=progressForm(employee);
 assert.equal(form.applyPositionSalary,false);
 assert.ok(validateProgress(form,employee,position).positionId);
 const next={...form,kind:'promotion',jobGradeId:'4',reason:'  Annual review  ',applyPositionSalary:true};
 assert.deepEqual(validateProgress(next,employee,position),{});
 assert.deepEqual(progressPayload(next,employee),{kind:'promotion',fromDepartmentId:1,fromPositionId:2,fromJobGradeId:3,departmentId:1,positionId:2,jobGradeId:4,reason:'Annual review',applyPositionSalary:true});
 assert.ok(validateProgress({...next,jobGradeId:''},employee,position).jobGradeId);
 assert.equal(assignmentText(employee),'Operations · Officer · Grade I');
});
test('Employees Progress is a management-only path',()=>{
 const hr={role:'employee',permissions:['employees.read','employees.progress.read','employees.progress.manage','employees.manage']};
 const finance={role:'employee',permissions:['employees.read','payroll.approve']};
 assert.ok(canOpenPath(hr,'/hr/employees-progress'));
 assert.equal(canOpenPath(finance,'/finance/employees-progress'),false);
 assert.equal(canOpenPath({role:'employee',permissions:['self.profile']},'/hr/employees-progress'),false);
});
