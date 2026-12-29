import {dashboardIssueDefinitions} from '../../../shared/dashboardIssues.mjs';

// Consolidate only within the existing priority section. The API still decides
// which issue categories are visible; a group cannot add access to any records.
const clusters=[
 {key:'employee_records',label:'Employee records & probation',members:['missing_salary','probation_ended']},
 {key:'payroll_settlements',label:'Payroll & settlements',members:['unpaid_payroll','payroll_approvals','loan_fund_transfer']},
 {key:'staff_loans',label:'Staff loans',members:['loan_approval','loan_disbursement']},
 {key:'per_diem',label:'Per diem',members:['per_diem_approval','per_diem_advance','per_diem_settlement']},
];
const clusterFor=new Map(clusters.flatMap(cluster=>cluster.members.map(key=>[key,cluster])));
const validCount=count=>Number.isSafeInteger(count)&&count>=0?count:null;

// A solid priority plate is reserved for known, strictly positive alert counts.
export function dashboardIssueCountTone(count){
 return Number.isSafeInteger(count)&&count>0?'positive':'neutral';
}

export function groupDashboardIssues(rows,priority){
 const visible=new Map(rows.map(row=>[row.key,validCount(row.count)]));
 const entries=new Map();
 for(const def of dashboardIssueDefinitions){
  if(def.group!==priority||!visible.has(def.key))continue;
  const member={...def,count:visible.get(def.key)};
  const cluster=clusterFor.get(def.key),key=cluster?.key??def.key;
  if(!entries.has(key))entries.set(key,{key,label:cluster?.label??def.label,members:[]});
  entries.get(key).members.push(member);
 }
 return [...entries.values()].map(entry=>{
  // A single authorized member remains a direct link, without an extra click.
  if(entry.members.length===1)return {...entry.members[0],members:entry.members};
  // These are counts of individual alerts, not a distinct employee/record total.
  // An unavailable member must not be presented as a known zero.
  const count=entry.members.every(member=>member.count!==null)?entry.members.reduce((sum,member)=>sum+member.count,0):null;
  return {...entry,count};
 });
}
