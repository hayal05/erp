import { Router } from 'express';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { HttpError, wrap } from '../middleware/error.js';
import { noStore } from '../middleware/noStore.js';
import { validate, v } from '../middleware/validate.js';
import { hasPermission } from '../services/permissions.js';
import { config } from '../config.js';
import { attendanceListQuery, ATTENDANCE_STATUSES } from '../services/hrSchemas.js';
import { permissionScope } from '../services/accessScope.js';
import { audit } from '../services/audit.js';
import { query } from '../db/pool.js';
import { appraisalReportLookups, appraisalReports } from '../services/appraisalReports.js';
import { communicationReports } from '../services/communicationReports.js';
import { approvalAuditReports } from '../services/approvalAuditReports.js';
import { accessReports } from '../services/accessReportDefinitions.js';
import { financeReports } from '../services/financeReportDefinitions.js';
import { payrollReports } from '../services/payrollReportDefinitions.js';
import { leaveReports } from '../services/leaveReportDefinitions.js';
import { employeeReports } from '../services/employeeReportDefinitions.js';
import { employeeReportLookups } from '../services/employeeReportData.js';
import { exceptionKinds, readAttendanceExceptions, readAttendanceCorrections } from '../services/attendanceReportDetails.js';
import { readMonthlyAttendance } from '../services/monthlyAttendance.js';
import { attendanceWord } from '../services/attendanceWord.js';
import { attendancePdf } from '../services/attendancePdf.js';
import { attendanceWorkbook } from '../services/attendanceWorkbook.js';
import { reportExportOverview, reportMetrics } from '../services/reportExportOverview.js';
import { staffLoanReports, staffLoanReportLookups } from '../services/staffLoanReports.js';
import { departmentRequestReports, requestReportLookups, requestReportPermission, requestReportIds } from '../services/departmentRequestReports.js';
import { perDiemReports, perDiemReportLookups } from '../services/perDiemReports.js';
import { analyticsRegistry, availableAnalytics, authorizedAnalysis } from '../services/analyticsRegistry.js';
import { listSavedViews, storeSavedView, deleteSavedView } from '../services/analyticsSavedViews.js';
import { renderAnalyticsExport } from '../services/analyticsExport.js';
import { withAnalyticsExport } from '../services/analyticsRead.js';
import { pageSchema } from '../services/sql.js';
import { companyDate } from '../services/attendance.js';
import { readAttendanceRecords } from './attendanceRecords.js';

const departmentFilter = { key: 'departmentId', label: 'Department', type: 'select', placeholder: 'All departments', lookup: 'departments' };
const employeeFilter = { key: 'employeeId', label: 'Employee', type: 'select', placeholder: 'All employees', lookup: 'employees' };
const monthlyCounts = [
  { key: 'present', header: 'Present' },
  { key: 'late', header: 'Late' },
  { key: 'absent', header: 'Absent' },
  { key: 'onLeave', header: 'On leave' },
  { key: 'incomplete', header: 'Incomplete' },
  { key: 'total', header: 'Total' },
];

const rangeFilters = [
  { key: 'from', label: 'From date', type: 'date', required: true },
  { key: 'to', label: 'To date', type: 'date', required: true },
  departmentFilter, employeeFilter,
];
const rangeSchema = {
  ...pageSchema,
  from: v.date({ required: true }),
  to: v.date({ required: true }),
  departmentId: attendanceListQuery.departmentId,
  employeeId: attendanceListQuery.employeeId,
};
const recordIdentity = [
  { key: 'workDate', header: 'Date', width: 15 },
  { key: 'employeeCode', header: 'Employee ID', width: 16 },
  { key: 'fullName', header: 'Employee', width: 27 },
  { key: 'departmentName', header: 'Department', width: 20 },
];
const exportDetails = { xlsx: attendanceWorkbook, pdf: attendancePdf };

function exceptionWord(data) {
  const rows = exceptionKinds.map(([key, label]) => ({
    label,
    count: data.rows.filter(row => row[key]).length,
  }));
  rows.push({ label: 'Unique attendance records', count: data.rows.length });
  return attendanceWord({
    ...data, rows, count: data.rows.length,
    columns: [{ key: 'label', header: 'Exception', width: 35 }, { key: 'count', header: 'Count' }],
    overview: { ...data.overview, metrics: [] },
  });
}

const reports = new Map([
  ['daily-attendance', {
    title: 'Daily attendance register',
    group: 'Attendance',
    permission: 'attendance.read',
    exports: { xlsx: attendanceWorkbook, pdf: attendancePdf },
    filters: [
      { key: 'date', label: 'Attendance date', type: 'date', required: true },
      departmentFilter, employeeFilter,
      { key: 'status', label: 'Status', type: 'select', placeholder: 'All statuses',
        options: ATTENDANCE_STATUSES.map(value => ({ value, label: value === 'on_leave' ? 'On leave' : value[0].toUpperCase() + value.slice(1) })) },
    ],
    schema: {
      ...pageSchema, date: v.date({ required: true }),
      departmentId: attendanceListQuery.departmentId,
      employeeId: attendanceListQuery.employeeId,
      status: attendanceListQuery.status,
    },
    columns: [
      { key: 'employeeCode', header: 'Employee ID' },
      { key: 'fullName', header: 'Employee' },
      { key: 'departmentName', header: 'Department' },
      { key: 'checkInTime', header: 'Check in' },
      { key: 'checkOutTime', header: 'Check out' },
      { key: 'status', header: 'Status' },
    ],
    preview: (user, { date, ...filters }) =>
      readAttendanceRecords(user, { ...filters, from: date, to: date }),
  }],
  ['monthly-attendance', {
    title: 'Monthly attendance summary',
    description: 'Counts use saved daily attendance records and current department assignments.',
    group: 'Attendance',
    permission: 'attendance.read',
    exports: { xlsx: attendanceWorkbook, pdf: attendancePdf, docx: attendanceWord },
    filters: [
      { key: 'month', label: 'Attendance month', type: 'month', required: true },
      { key: 'groupBy', label: 'Group by', type: 'select', default: 'employee',
        options: [{ value: 'employee', label: 'Employee' }, { value: 'department', label: 'Department' }] },
      departmentFilter, employeeFilter,
    ],
    schema: {
      ...pageSchema,
      month: v.string({ required: true, pattern: /^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/, patternMessage: 'Use YYYY-MM' }),
      groupBy: v.enum({ values: ['employee', 'department'], default: 'employee' }),
      departmentId: attendanceListQuery.departmentId,
      employeeId: attendanceListQuery.employeeId,
    },
    columns: [
      { key: 'employeeCode', header: 'Employee ID', width: 18 },
      { key: 'fullName', header: 'Employee', width: 32 },
      { key: 'departmentName', header: 'Department', width: 28 },
      ...monthlyCounts,
    ],
    preview: readMonthlyAttendance,
  }],
  ['attendance-exceptions', {
    title: 'Attendance exceptions',
    description: 'Reviews saved attendance records. A record can have multiple exceptions, so category counts can overlap.',
    exportCounts: exceptionKinds,
    group: 'Attendance',
    permission: 'attendance.read',
    exports: { ...exportDetails, docx: exceptionWord },
    filters: [...rangeFilters, { key: 'kind', label: 'Exception', type: 'select',
      placeholder: 'All exceptions', options: exceptionKinds.map(([value, label]) => ({ value, label })) }],
    schema: { ...rangeSchema, kind: v.enum({ values: exceptionKinds.map(([key]) => key) }) },
    columns: [...recordIdentity,
      { key: 'checkInTime', header: 'Check in', width: 12 },
      { key: 'checkOutTime', header: 'Check out', width: 12 },
      { key: 'lateMinutes', header: 'Late minutes', width: 14 },
      { key: 'exception', header: 'Exception', width: 28 },
    ],
    preview: readAttendanceExceptions,
  }],
  ['attendance-corrections', {
    title: 'Attendance correction history',
    description: 'Filters by attendance date. Approval details appear when an approval was recorded.',
    group: 'Attendance',
    permission: 'attendance.manage',
    additionalPermission: 'audit.hr',
    exports: exportDetails,
    filters: rangeFilters,
    schema: rangeSchema,
    columns: [...recordIdentity,
      { key: 'changes', header: 'Changes', width: 32 },
      { key: 'reason', header: 'Reason', width: 30 },
      { key: 'modified', header: 'Modified by and at', width: 26 },
      { key: 'approved', header: 'Approved by and at', width: 26 },
    ],
    preview: readAttendanceCorrections,
  }],
  ...employeeReports,
  ...leaveReports,
  ...payrollReports,
  ...financeReports,
  ...staffLoanReports,
  ...perDiemReports,
  ...departmentRequestReports,
  ...accessReports,
  ...approvalAuditReports,
  ...communicationReports,
  ...appraisalReports,
]);

function reportColumns(report, filters) {
  if (filters.groupBy === 'department') {
    return report.columns.filter(column => column.key !== 'employeeCode' && column.key !== 'fullName');
  }
  return report.columns;
}

function metadata(id, { title, group, description, lookupPath, exports, filters, columns }) {
  return { id, title, group, description, lookupPath, formats: Object.keys(exports), filters, columns };
}

const reportPermissions = report => report.permissions ?? [report.permission];

const router = Router();
router.use(noStore, requireAuth);

router.get('/', (req, res) => {
  const items = [...reports]
    .filter(([, report]) => reportPermissions(report).some(permission => hasPermission(req.user, permission)) &&
      (!report.companyWide || permissionScope(req.user, report.permission) === null) &&
      (!report.additionalPermission || hasPermission(req.user, report.additionalPermission)))
    .map(([id, report]) => metadata(id, report));
  res.json({ items, analytics: availableAnalytics(req.user), today: companyDate() });
});

router.get('/employee-lookups', requirePermission('employees.read'), wrap(async (req, res) => {
  res.json(await employeeReportLookups(req.user));
}));

router.get('/leave-lookups', requirePermission('leave.read'), wrap(async (req, res) => {
  res.json(await employeeReportLookups(req.user, 'leave.read'));
}));

router.get('/payroll-lookups', requirePermission('payroll.read'), wrap(async (req, res) => {
  res.json(await employeeReportLookups(req.user, 'payroll.read'));
}));

router.get('/company-cost-lookups', requirePermission('company_costs.read'), wrap(async (req, res) => {
  res.json(await employeeReportLookups(req.user, 'company_costs.read'));
}));

router.get('/access-lookups', requirePermission('access.manage'), wrap(async (req, res) => {
  res.json(await employeeReportLookups(req.user, 'access.read'));
}));

router.get('/appraisal-lookups', requirePermission('appraisals.read'), wrap(async (req, res) => {
  res.json(await appraisalReportLookups(req.user));
}));

router.get('/staff-loan-lookups', requirePermission('staff_loans.read'), wrap(async (req, res) => {
  res.json(await staffLoanReportLookups(req.user));
}));

router.get('/requests-lookups',requirePermission(requestReportPermission),wrap(async(req,res)=>res.json(await requestReportLookups(req.user))));
router.get('/per-diem-lookups', requirePermission('per_diem.read'), wrap(async (req,res)=>res.json(await perDiemReportLookups(req.user))));

// Saved presets are per authenticated account. No report results are stored.
router.get('/analytics/views', wrap(async (req,res)=>{
  res.json(await listSavedViews(req.user));
}));
router.post('/analytics/views', wrap(async (req,res)=>{
  res.status(201).json(await storeSavedView(req.user,req.body));
}));
const viewId=(req)=>{
  const id=Number(req.params.id);
  if(!/^\d+$/.test(req.params.id)||!Number.isSafeInteger(id)||id<1)throw new HttpError(400,'Invalid saved view ID','validation');
  return id;
};
router.put('/analytics/views/:id',wrap(async (req,res)=>{
  res.json(await storeSavedView(req.user,req.body,viewId(req)));
}));
router.delete('/analytics/views/:id',wrap(async (req,res)=>{
  await deleteSavedView(req.user,viewId(req));res.status(204).end();
}));

for(const definition of analyticsRegistry){
  const guards=definition.permissions.map(permission=>requirePermission(permission));
  const path=`/analytics/${definition.id}`;
  router.get(path+'/lookups',...guards,wrap(async (req,res)=>{
    const def=authorizedAnalysis(req.user,definition.id);
    res.json(await def.lookups(req.user));
  }));
  router.get(path,...guards,validate(definition.schema,'query'),wrap(async (req,res)=>{
    const def=authorizedAnalysis(req.user,definition.id);
    res.json(await def.read(req.user,req.query));
  }));
  for(const format of ['xlsx','pdf']){
    router.get(path+'/export.'+format,...guards,validate({...definition.schema,datasetKey:v.string({max:160})},'query'),wrap(async (req,res)=>{
      const def=authorizedAnalysis(req.user,definition.id);
      const {datasetKey,...filters}=req.query;
      const result=await def.read(req.user,filters);
      const {buffer,rowCount}=await withAnalyticsExport(()=>renderAnalyticsExport(def,result,filters,datasetKey,format));
      await audit({query},{actorId:req.user.id,action:'report.export',entityType:'report',entityId:def.id,
        details:{report:def.id,format,filters,datasetKey:datasetKey??null,rowCount,analytics:true}});
      const stamp=filters.fromMonth?filters.fromMonth+'-to-'+filters.toMonth:filters.year??result.asOf??companyDate();
      res.attachment(`${def.id}-analytics-${stamp}.${format}`);
      res.type(contentTypes[format]).send(Buffer.from(buffer));
    }));
  }
}

const MAX_EXPORT_ROWS = 5000;
const contentTypes = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

for (const [id, report] of reports) {
  const permissions = reportPermissions(report);
  const guards = permissions.map(permission => [permission, requirePermission(permission)]);
  const requireReportPermission = (req, res, next) =>
    (guards.find(([permission]) => hasPermission(req.user, permission)) ?? guards[0])[1](req, res, next);
  const reportGuards = [requireReportPermission];
  if (report.additionalPermission) reportGuards.push(requirePermission(report.additionalPermission));
  if (report.companyWide) reportGuards.push((req, _res, next) => {
    if (permissionScope(req.user, report.permission) !== null) {
      return next(new HttpError(403, 'This report requires All employees scope', 'forbidden'));
    }
    next();
  });
  router.get(`/${id}/preview`, ...reportGuards, validate(report.schema, 'query'),
    wrap(async (req, res) => {
      const result = await report.preview(req.user, req.query);
      const columns = reportColumns(report, req.query);
      // Return only the report columns and the row identifier.
      const items = result.items.map(row => ({
        id: row.id,
        ...Object.fromEntries(columns.map(({ key }) => [key, row[key]])),
      }));
      // A native aggregate may cover all filtered rows. Otherwise only calculate
      // an overview when the complete filtered result fits in this response.
      // Do not present page subtotals as company/report totals.
      const summaryMetrics = result.summaryMetrics ?? (req.query.page === 1 && items.length === result.total
        ? reportMetrics({ id, report, columns, rows: items }).map(([label, value]) => ({ label, value })) : []);
      res.json({ ...result, columns, items, summaryMetrics });
    }));
  for (const [format, render] of Object.entries(report.exports)) {
    router.get(`/${id}/export.${format}`, ...reportGuards, validate(report.schema, 'query'),
      wrap(async (req, res) => {
        const result = await report.preview(req.user, { ...req.query, page: 1, pageSize: MAX_EXPORT_ROWS + 1 });
        if (result.total > MAX_EXPORT_ROWS || result.items.length > MAX_EXPORT_ROWS) {
          throw new HttpError(422, 'This report exceeds 5,000 rows. Narrow the filters and try again.', 'export_limit');
        }
        const { date, month, year, from, to } = req.query;
        const period = from && to ? `${from} to ${to}` : from ? `From ${from}` : to ? `Through ${to}` : undefined;
        const asOf = date || month || year || period ? undefined : result.today ?? companyDate();
        const filters = Object.fromEntries(report.filters
          .filter(({ key }) => req.query[key] !== undefined)
          .map(({ key }) => [key, req.query[key]]));
        const columns = reportColumns(report, req.query);
        const generatedAt = new Date();
        const overview = reportExportOverview({
          id, report, filters, columns, rows: result.items, generatedAt, timeZone: config.company.timezone,
        });
        if(id==='requests-register'&&result.summaryMetrics)overview.metrics=result.summaryMetrics.map(({label,value})=>[label,value]);
        const buffer = await render({
          title: report.title, company: config.company.name, date, month, year, period, asOf, group: report.group,
          layout: report.layout, columns, rows: result.items, generatedAt, overview,
        });
        await audit({ query }, {
          actorId: req.user.id, action: 'report.export', entityType: 'report', entityId: id,
          details: { report: id, format, filters:requestReportIds.includes(id)?Object.fromEntries(Object.entries(filters).filter(([key])=>key!=='search')):filters, rowCount: result.items.length },
        });
        res.attachment(`${id}-${date ?? month ?? year ?? (from && to ? `${from}-to-${to}` : from ?? to ?? asOf)}.${format}`);
        res.type(contentTypes[format]).send(Buffer.from(buffer));
      }));
  }
}

export default router;
