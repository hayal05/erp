import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LETTER_KINDS,requiresLetterSource,fillLetterTemplate,templateProblem} from '../../shared/letters.mjs';
import {activityScopePlan} from '../../shared/accessActivities.mjs';
import {permissionsFor} from '../../backend/src/services/permissions.js';
import {canOpenPath} from '../src/api/workspaces.js';
import {auditScope} from '../src/api/auditScope.js';
test('letter types and allowed placeholder substitution',()=>{
 assert.equal(LETTER_KINDS.length,10);
 assert.equal(requiresLetterSource('promotion'),true);
 assert.equal(requiresLetterSource('resignation'),true);
 assert.equal(requiresLetterSource('custom'),false);
 assert.equal(fillLetterTemplate('promotion','Dear {{employee_name}} — {{new_position}}',{employee_name:'ሀና',new_position:'Manager'}),'Dear ሀና — Manager');
 assert.ok(templateProblem('custom','{{new_position}}'));
 assert.ok(templateProblem('custom','{{employee_name'));
});
test('letter activities independently scope writer, reviewer, template editor and audit',()=>{
 const plan=activityScopePlan(['letters.manage','letters.templates.manage'],'departments');
 assert.deepEqual(plan.excluded,['letters.templates.manage']);assert.ok(plan.permissions.includes('letters.read'));assert.ok(!plan.permissions.includes('letters.approve'));
 const user={role:'employee',accessRoles:[],customGrants:[{scopeType:'departments',departmentIds:[1],permissions:plan.permissions}]};
 user.permissions=permissionsFor(user);
 assert.equal(canOpenPath(user,'/hr/letters'),true);
 assert.equal(auditScope('/hr/letters',user).area,'letters');
 const reader={role:'employee',accessRoles:[],customGrants:[{scopeType:'all',permissions:['letters.read']}]};
 reader.permissions=permissionsFor(reader);assert.equal(canOpenPath(reader,'/hr/letters'),true);assert.equal(auditScope('/hr/letters',reader),null);
});
