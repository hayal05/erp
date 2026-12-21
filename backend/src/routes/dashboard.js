import {Router} from 'express';
import {withTransaction} from '../db/pool.js';
import {wrap} from '../middleware/error.js';
import {requirePermission} from '../middleware/auth.js';
import {noStore} from '../middleware/noStore.js';
import {loadDashboard} from '../services/dashboard.js';
import {loadDashboardIssues,loadDashboardIssueRecords} from '../services/dashboardIssues.js';
import {validate} from '../middleware/validate.js';
import {pageSchema} from '../services/sql.js';
const router=Router();
router.use(noStore,requirePermission('dashboard.read'));
router.get('/',wrap(async(req,res)=>{
 res.json(await withTransaction(async db=>{await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');return loadDashboard(db,{user:req.user});}));
}));
const readIssues=fn=>withTransaction(async db=>{await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');return fn(db);});
router.get('/issues',wrap(async(req,res)=>res.json(await readIssues(db=>loadDashboardIssues(db,{user:req.user})))));
router.get('/issues/:key',validate(pageSchema,'query'),wrap(async(req,res)=>res.json(await readIssues(db=>loadDashboardIssueRecords(db,req.params.key,req.query,{user:req.user})))));
export default router;
