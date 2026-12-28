// Business labels for review screens; API routes stay internal.
export function changeLabel(method,path){
 const p=path.replace(/^\/api\//,'').split('/'),last=p.at(-1),id=p.find(v=>/^\d+$/.test(v));
 if(p[0]==='employees'&&last==='progress')return `Record employee progress #${id}`;
 if(p[0]==='employees'&&last==='photo')return `Update employee profile photo #${id}`;
 if(p[0]==='employees'&&last==='attachments')return `Add employee attachment #${id}`;
 if(p[0]==='training')return p[1]==='calls'?(method==='POST'?'Post training call':`Update training call #${id}`):(method==='POST'?'Record training participant':`Update training record #${id}`);
 if(p[0]==='retirement')return 'Update retirement age';
 if(p[0]==='vacancies')return p.includes('applications')?`Review vacancy application #${last}`:method==='POST'?'Post internal vacancy':`Update vacancy #${id}`;
 if(p[0]==='payroll')return last==='approve'?`Approve payroll #${id}`:last==='pay'?`Record payroll payment #${id}`:last==='regenerate'?`Regenerate payroll #${id}`:p.includes('entries')?`Update salary in payroll #${id}`:'Generate payroll';
 if(p[0]==='settlements')return `Record settlement for payroll #${id}`;
 if(p[0]==='staff-loans'&&p[1]==='types')return method==='POST'?'Add staff loan type':`Update staff loan type #${id}`;
 if(p[0]==='per-diem'&&p[1]==='rates')return method==='POST'?'Add per diem rate':`Update per diem rate #${id}`;
 if(p[0]==='leave-admin'&&p[1]==='types')return method==='POST'?'Add leave type':`Update leave type #${id}`;
 if(p[0]==='leave-admin')return 'Adjust leave entitlement';
 const resource=p.includes('positions')?'position':p.includes('holidays')?'holiday':({'employees':'employee','departments':'department','positions':'position','shifts':'shift','attendance-records':'attendance record','salary-profiles':'salary profile','announcements':'announcement','deductions':'deduction','payroll-settings':'payroll settings'}[p[0]]||'administrative record');
 const action=last==='activate'?'Activate':last==='deactivate'?'Deactivate':last==='suspend'?'Suspend':last==='terminate'?'Terminate':last==='resign'?'Record resignation for':method==='DELETE'?'Delete':method==='POST'?'Create':'Update';
 return `${action} ${resource}${id?` #${id}`:''}`;
}
export const fieldLabel=key=>String(key).replace(/([a-z])([A-Z])/g,'$1 $2').replaceAll('_',' ').replace(/^./,s=>s.toUpperCase());
