// Fixed issue categories and their existing management destinations; no user-controlled routes.
export const dashboardIssueDefinitions=Object.freeze([
 {key:'incomplete_attendance',group:'urgent',label:'Incomplete attendance',module:'attendance'},
 {key:'missing_salary',group:'urgent',label:'Missing salary profiles',module:'employees'},
 {key:'probation_ended',group:'urgent',label:'Probation ended',module:'employees'},
 {key:'retirement_reached',group:'urgent',label:'Retirement age reached',module:'retirement'},
 {key:'pending_leave',group:'pending',label:'Leave requests',module:'leave'},
 {key:'employee_approvals',group:'pending',label:'Employee changes / progress approvals',module:'approvals'},
 {key:'pending_letters',group:'pending',label:'Letters awaiting approval',module:'letters'},
 {key:'unpaid_payroll',group:'pending',label:'Unpaid payroll periods',module:'payroll'},
 {key:'payroll_approvals',group:'pending',label:'Payroll approval requests',module:'approvals'},
 {key:'other_approvals',group:'pending',label:'Other approval requests',module:'approvals'},
 {key:'probation_upcoming',group:'upcoming',label:'Probation ending within 30 days',module:'employees'},
 {key:'retirement_upcoming',group:'upcoming',label:'Retirement within 3 months',module:'retirement'},
 {key:'training_upcoming',group:'upcoming',label:'Training calls within 30 days',module:'training'},
 {key:'appraisal_upcoming',group:'upcoming',label:'Appraisals due within 30 days',module:'appraisals'},
]);
export const dashboardIssueDefinition=key=>dashboardIssueDefinitions.find(issue=>issue.key===key);
