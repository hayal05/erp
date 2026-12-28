import test from 'node:test';
import assert from 'node:assert/strict';
import {dashboardIssueDefinitions} from '../../shared/dashboardIssues.mjs';
import {issueHref,issueLocation,recordHref,positiveId} from '../src/pages/dashboardIssueLinks.js';
import {workspacePath} from '../src/api/workspaces.js';

test('all issue links identify their own filtered management module in HR and Finance',()=>{
 assert.equal(dashboardIssueDefinitions.length,27);
 for(const issue of dashboardIssueDefinitions){
  const url=new URL(issueHref(issue.key),'https://example.test');
  assert.equal(url.pathname,'/hr/'+issue.module);
  assert.equal(issueLocation(url.pathname,url.search),issue);
  assert.equal(issueLocation(workspacePath(url.pathname,'/finance'),url.search),issue);
  assert.equal(issueLocation('/portal',url.search),null);
  assert.equal(issueLocation('/hr/not-the-destination',url.search),null);
  const record=new URL(recordHref(issue.key,{name:'Course & provider',date:'2026-12-21',employeeId:5,employeeCode:'E&1',recordId:7,vacancyId:3}),'https://example.test');
  assert.equal(record.pathname,'/hr/'+issue.module,issue.key);
  assert.equal(record.searchParams.has('dashboardIssue'),false,'record links return to the existing module controls');
 }
 assert.equal(issueHref('unknown'),null);
 assert.equal(issueLocation('/hr/leave','?dashboardIssue=unknown'),null);
});
test('row actions carry exact record or employee/date filters and encode identifiers safely',()=>{
 const row={name:'Course & provider',date:'2026-12-21',employeeId:5,employeeCode:'E&1',recordId:7,vacancyId:3};
 const params=key=>new URL(recordHref(key,row),'https://example.test').searchParams;
 assert.deepEqual(Object.fromEntries(params('incomplete_attendance')),{view:'archive',from:row.date,to:row.date,employeeId:'5',status:'incomplete'});
 assert.equal(params('missing_salary').get('search'),'E&1');
 assert.equal(params('pending_leave').get('employeeId'),'5');
 assert.deepEqual(Object.fromEntries(params('pending_vacancy_applications')),{vacancyId:'3',applicationId:'7'});
 assert.equal(params('pending_letters').get('letterId'),'7');
 assert.equal(params('employee_approvals').get('requestId'),'7');
 assert.equal(params('unpaid_payroll').get('period'),'7');
 assert.equal(params('training_upcoming').get('callId'),'7');
 assert.equal(params('training_upcoming').get('title'),'Course & provider');
 assert.equal(params('appraisal_upcoming').get('cycleId'),'7');
 for(const key of ['loan_overdue','loan_approval','loan_disbursement'])assert.deepEqual(Object.fromEntries(params(key)),{loanId:'7'});
 assert.deepEqual(Object.fromEntries(params('loan_fund_transfer')),{loanFundPeriodId:'7'});
 for(const key of ['per_diem_returned','per_diem_settlement'])assert.deepEqual(Object.fromEntries(params(key)),{perDiemId:'7',view:'settlements'});
 for(const key of ['per_diem_approval','per_diem_advance','per_diem_upcoming'])assert.deepEqual(Object.fromEntries(params(key)),{perDiemId:'7'});
 for(const key of ['requests_overdue','requests_open','requests_upcoming'])assert.deepEqual(Object.fromEntries(params(key)),{requestId:'7',view:'inbox'});
 for(const invalid of ['-1','1.2','1e3','0','abc','9007199254740993',''])assert.equal(positiveId(invalid),null);
 assert.equal(positiveId('42'),42);
});
