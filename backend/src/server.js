import customAccessRoutes from './routes/customAccess.js';
import employeeAttachmentRoutes from './routes/employeeAttachments.js';
import retirementRoutes from './routes/retirement.js';
import staffLoanRoutes from './routes/staffLoans.js';
import perDiemRoutes from './routes/perDiem.js';
import departmentRequestRoutes from './routes/departmentRequests.js';
import lettersRoutes from './routes/letters.js';
import trainingRoutes from './routes/training.js';
import vacancyRoutes from './routes/vacancies.js';
import {incrementalReads} from './middleware/incrementalReads.js';
import express from 'express';
import changeRequestRoutes from './routes/changeRequests.js';
import helmet from 'helmet';
import { pathToFileURL } from 'node:url';
import { config } from './config.js';
import { cors } from './middleware/cors.js';
import { cookieParser, loadSession } from './middleware/session.js';
import { csrfProtection } from './middleware/csrf.js';
import { passwordChangeGate } from './middleware/passwordChange.js';
import { lockGate } from './middleware/lock.js';
import announcementRoutes from './routes/announcements.js';
import auditHistoryRoutes from './routes/auditHistory.js';
import accessManagementRoutes from './routes/accessManagement.js';
import authRoutes from './routes/auth.js';
import profileRoutes from './routes/profile.js';
import employeeRoutes from './routes/employees.js';
import departmentRoutes from './routes/departments.js';
import positionRoutes from './routes/positions.js';
import shiftRoutes from './routes/shifts.js';
import qrRoutes from './routes/qr.js';
import attendanceRoutes from './routes/attendance.js';
import myAppraisalRoutes from './routes/myAppraisals.js';
import appraisalRoutes from './routes/appraisals.js';
import reportRoutes from './routes/reports.js';
import attendanceRecordRoutes from './routes/attendanceRecords.js';
import leaveRoutes from './routes/leave.js';
import leaveAdminRoutes from './routes/leaveAdmin.js';
import settingsRoutes from './routes/settings.js';
import payrollSettingsRoutes from './routes/payrollSettings.js';
import dashboardRoutes from './routes/dashboard.js';
import payslipRoutes from './routes/payslips.js';
import settlementRoutes from './routes/settlements.js';
import payrollCostRoutes from './routes/payrollCosts.js';
import payrollRoutes from './routes/payroll.js';
import salaryProfileRoutes from './routes/salaryProfiles.js';
import deductionRoutes from './routes/deductions.js';
import { notFound, errorHandler } from './middleware/error.js';
import { frontendRouter } from './middleware/frontend.js';

// serveFrontend: true/false forces it; by default only production serves frontend/dist (when built).
export function createApp({ serveFrontend = config.isProd, frontendDist } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Render terminates TLS in front of the app

  app.use(helmet());
  app.use(cors);
  // Larger selfie/document bodies are parsed only by their guarded upload routes.
  const json = express.json({ limit: '100kb' });
  app.use((req, res, next) => ((req.path === '/api/attendance/scan'||(req.method==='POST'&&/^\/api\/(?:employees|requests(?:\/inbox)?)\/\d+\/attachments\/?$/.test(req.path))||(req.method==='PUT'&&/^\/api\/employees\/\d+\/photo\/?$/.test(req.path))) ? next() : json(req, res, next)));

  // Lightweight liveness check for UptimeRobot. Deliberately does not touch the database.
  app.get('/health', (req, res) => res.status(200).json({ status: 'ok' }));

  // Single-URL hosting: serve the built React app. Mounted BEFORE the session, CSRF and lock layers on
  // purpose: pages and assets are public, must not cost a database lookup, and must still load on a
  // locked tablet after a refresh. The router ignores /api and /health, which fall through below.
  const web = serveFrontend ? frontendRouter(frontendDist) : null;
  if (web) app.use(web);

  app.use(cookieParser());
  app.use(loadSession); // after /health so uptime pings never touch the database
  app.use(csrfProtection);
  app.use(passwordChangeGate);
  app.use(lockGate); // a locked tablet session can only reach the allowlist (middleware/lock.js)

  app.use(incrementalReads());

  const operations=express.Router();
  operations.use('/api/appraisals', appraisalRoutes);
  operations.use('/api/retirement', retirementRoutes);
  operations.use('/api/vacancies', vacancyRoutes);
  operations.use('/api/training', trainingRoutes);
  operations.use('/api/announcements', announcementRoutes);
  operations.use('/api/employees', employeeAttachmentRoutes);
  operations.use('/api/employees', employeeRoutes);
  operations.use('/api/departments', departmentRoutes);
  operations.use('/api/positions', positionRoutes);
  operations.use('/api/shifts', shiftRoutes);
  operations.use('/api/attendance-records', attendanceRecordRoutes);
  operations.use('/api/staff-loans', staffLoanRoutes);
  operations.use('/api/per-diem', perDiemRoutes);
  operations.use('/api/leave-admin', leaveAdminRoutes);
  operations.use('/api/settings', settingsRoutes);
  operations.use('/api/payroll-settings', payrollSettingsRoutes);
  operations.use('/api/deductions', deductionRoutes);
  operations.use('/api/salary-profiles', salaryProfileRoutes);
  operations.use('/api/settlements', settlementRoutes);
  operations.use('/api/payroll', payrollRoutes);
  app.use('/api/change-requests', changeRequestRoutes(operations));

  app.use('/api/retirement', retirementRoutes);
  app.use('/api/vacancies', vacancyRoutes);
  app.use('/api/training', trainingRoutes);
  app.use('/api/announcements', announcementRoutes);
  app.use('/api/audit-history', auditHistoryRoutes);
  app.use('/api/staff-loans', staffLoanRoutes);
  app.use('/api/per-diem', perDiemRoutes);
  app.use('/api/requests', departmentRequestRoutes);
  app.use('/api/letters', lettersRoutes);
  app.use('/api/custom-access', customAccessRoutes);
  app.use('/api/access-management', accessManagementRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/profile', profileRoutes);
  app.use('/api/employees', employeeAttachmentRoutes);
  app.use('/api/employees', employeeRoutes);
  app.use('/api/departments', departmentRoutes);
  app.use('/api/positions', positionRoutes); // edit/delete by id; list+create live under /api/departments/:id/positions (6.3)
  app.use('/api/shifts', shiftRoutes);
  app.use('/api/qr', qrRoutes);
  app.use('/api/attendance', attendanceRoutes);
  app.use('/api/attendance-records', attendanceRecordRoutes); // HR list + selfie links (2.17)
  app.use('/api/leave', leaveRoutes); // employee leave: balances, requests, cancel (3.3); HR decisions come in 3.4
  app.use('/api/leave-admin', leaveAdminRoutes); // HR queue, decisions, entitlements (3.4)
  app.use('/api/payroll-settings', payrollSettingsRoutes); // brackets (4.5), pension + bases (4.6); other taxes follow
  app.use('/api/deductions', deductionRoutes);
  app.use('/api/salary-profiles', salaryProfileRoutes);
  app.use('/api/settlements', settlementRoutes);
  app.use('/api/payroll-costs', payrollCostRoutes);
  app.use('/api/payroll', payrollRoutes);
  app.use('/api/payslips', payslipRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/appraisals', appraisalRoutes);
  app.use('/api/my-appraisals', myAppraisalRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/settings', settingsRoutes); // holidays (3.7); payroll settings join in Phase 4
  // More routers are mounted here by later tasks (qr, attendance, ...).

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

export const app = createApp();

// Only listen when run directly (`node src/server.js`), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = app.listen(config.port, '0.0.0.0', () =>
    console.log(`Natra ERP API listening on :${config.port}`));
  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
