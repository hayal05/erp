import test from 'node:test';
import assert from 'node:assert/strict';
import {dashboardIssueDefinitions} from '../../shared/dashboardIssues.mjs';
import {dashboardIssueCountTone,groupDashboardIssues} from '../src/pages/dashboardIssueGroups.js';

const priorities=['urgent','pending','upcoming'];
const all=dashboardIssueDefinitions.map((def,i)=>({...def,count:i}));

test('all 27 issue types belong to 21 top-level rows in their original priority sections',()=>{
 const byGroup=priorities.map(priority=>groupDashboardIssues(all,priority));
 assert.deepEqual(byGroup.map(entries=>entries.length),[6,9,6]);
 const members=byGroup.flatMap((entries,i)=>entries.flatMap(entry=>{
  assert.ok(entry.members.every(member=>member.group===priorities[i]));
  return entry.members.map(member=>member.key);
 }));
 assert.deepEqual([...members].sort(),dashboardIssueDefinitions.map(issue=>issue.key).sort());
 assert.equal(new Set(members).size,27);
 assert.deepEqual(byGroup.flat().filter(entry=>entry.members.length>1).map(entry=>[entry.key,entry.members.map(member=>member.key)]),[
  ['employee_records',['missing_salary','probation_ended']],
  ['payroll_settlements',['unpaid_payroll','payroll_approvals','loan_fund_transfer']],
  ['staff_loans',['loan_approval','loan_disbursement']],
  ['per_diem',['per_diem_approval','per_diem_advance','per_diem_settlement']],
 ]);
});

test('collapsed counters sum only live alerts in the same priority group, including zero',()=>{
 const rows=[{key:'loan_disbursement',count:2},{key:'loan_approval',count:5},{key:'loan_overdue',count:3},{key:'per_diem_approval',count:0},{key:'per_diem_advance',count:0},{key:'per_diem_settlement',count:0},{key:'per_diem_upcoming',count:4}];
 const pending=groupDashboardIssues(rows,'pending');
 assert.deepEqual(pending.map(entry=>[entry.key,entry.count]),[['staff_loans',7],['per_diem',0]]);
 assert.deepEqual(pending[0].members.map(member=>member.count),[5,2]);
 assert.deepEqual(groupDashboardIssues(rows,'urgent').map(entry=>[entry.key,entry.count]),[['loan_overdue',3]]);
 assert.deepEqual(groupDashboardIssues(rows,'upcoming').map(entry=>[entry.key,entry.count]),[['per_diem_upcoming',4]]);
});

test('scope-restricted grouping contains only returned members and leaves singletons directly clickable',()=>{
 const rows=[{key:'per_diem_approval',count:2},{key:'per_diem_settlement',count:4},{key:'loan_disbursement',count:1},{key:'unknown',count:50}];
 const pending=groupDashboardIssues(rows,'pending');
 assert.deepEqual(pending.map(entry=>[entry.key,entry.label,entry.count,entry.members.map(member=>member.key)]),[
  ['loan_disbursement','Staff loans awaiting disbursement',1,['loan_disbursement']],
  ['per_diem','Per diem',6,['per_diem_approval','per_diem_settlement']],
 ]);
 assert.deepEqual(groupDashboardIssues(rows,'urgent'),[]);
});

test('unavailable counts are never fabricated as zero or presented as a complete combined count',()=>{
 const pending=groupDashboardIssues([{key:'loan_approval',count:null},{key:'loan_disbursement',count:3},{key:'pending_leave',count:-1}],'pending');
 assert.equal(pending[0].count,null);
 assert.equal(pending[1].count,null);
 assert.deepEqual(pending[1].members.map(member=>member.count),[null,3]);
});

test('solid counter plates are only used for known counts greater than zero',()=>{
 for(const count of [1,2,42,Number.MAX_SAFE_INTEGER])assert.equal(dashboardIssueCountTone(count),'positive');
 for(const count of [0,null,undefined,-1,NaN,Infinity,1.5,'2'])assert.equal(dashboardIssueCountTone(count),'neutral');
 const grouped=groupDashboardIssues([{key:'loan_approval',count:0},{key:'loan_disbursement',count:2},{key:'pending_leave',count:0}],'pending');
 assert.equal(dashboardIssueCountTone(grouped.find(entry=>entry.key==='staff_loans').count),'positive');
 assert.equal(dashboardIssueCountTone(grouped.find(entry=>entry.key==='pending_leave').count),'neutral');
});
