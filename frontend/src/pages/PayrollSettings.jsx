import { PageHeading, SectionTabs } from '../components/PageLayout.jsx';
import {useAuth} from '../api/auth.jsx';
import {allowed} from '../api/workspaces.js';
import {workspaceArea} from '../api/workspaces.js';
import AttendanceDeductionSettings from './AttendanceDeductionSettings.jsx';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import DeductionsTab from './DeductionsTab.jsx';
import IncomeTaxTab from './IncomeTaxTab.jsx';
import OtherTaxesTab from './OtherTaxesTab.jsx';
import PensionTab from './PensionTab.jsx';
import { PAYROLL_TABS, tabFromParam } from './payrollSettingsView.js';

// Payroll settings (spec 12): Income Tax, Pension, Other Taxes, Other Deductions. This is the shell: tabs, loading and error states.
// All four tabs are real components now. The server enforces everything; HR only (locked tablet gets 423).
export default function PayrollSettings() {
  const {user}=useAuth();
  const readOnly=!allowed(user,'payroll_settings.manage');
  const {pathname}=useLocation();
  const [params, setParams] = useSearchParams();
  const active = tabFromParam(params.get('tab'));
  const choose = key => setParams(key === PAYROLL_TABS[0].key ? {} : { tab: key }, { replace: true });
  return (
    <section className="stack payroll-settings-page">
      <PageHeading title="Payroll settings" meta={readOnly && <span className="badge neutral">View only</span>}
        actions={<Link className="btn sm" to={workspaceArea(pathname)==='finance'?'/finance/payroll':'/hr/settings'}>{workspaceArea(pathname)==='finance'?'← Payroll':'← Settings'}</Link>}/>
      <SectionTabs label="Payroll settings" items={PAYROLL_TABS.map(t=>[t.key,t.label])} value={active} onChange={choose} idPrefix="payroll-settings"/>
      {PAYROLL_TABS.map(t=><div key={t.key} role="tabpanel" id={`payroll-settings-panel-${t.key}`} aria-labelledby={`payroll-settings-tab-${t.key}`} className="payroll-settings-panel" hidden={active!==t.key}>
        {active===t.key&&<fieldset disabled={readOnly && active!=='other-deductions'} style={{border:0,padding:0,margin:0,minWidth:0}}>
        {active === 'income-tax' ? <IncomeTaxTab /> : active === 'pension' ? <PensionTab /> : active === 'other-taxes' ? <OtherTaxesTab /> : <div className="stack"><fieldset disabled={readOnly} style={{border:0,padding:0,margin:0}}><AttendanceDeductionSettings /></fieldset><DeductionsTab readOnly={!allowed(user,'deductions.manage')} /></div>}
        </fieldset>}
      </div>)}
      <small className="muted">Regenerate drafts to apply changes; approved payroll stays unchanged.</small>
    </section>
  );
}
