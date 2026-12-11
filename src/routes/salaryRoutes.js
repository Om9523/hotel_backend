const express = require('express');
const router = express.Router();
const salaryController = require('../controllers/salaryController');
const { requireAuth, requirePasswordChanged } = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');

router.use(requireAuth, requirePasswordChanged);

// Super Admin (read-only) & Manager read salary summaries & PDF slips
router.get(
  '/',
  requireRoles('super_admin', 'manager'),
  salaryController.getMonthlySalaries
);
router.get(
  '/:id/slip',
  requireRoles('super_admin', 'manager'),
  salaryController.downloadSalarySlip
);

// Manager recalculates and finalizes/locks month
router.post(
  '/recalculate',
  requireRoles('manager'),
  validate(salaryController.monthSchema),
  salaryController.recalculateSalaries
);
router.post(
  '/finalize',
  requireRoles('manager'),
  validate(salaryController.monthSchema),
  salaryController.finalizeMonth
);

module.exports = router;
