const express = require('express');
const router = express.Router();
const salaryController = require('../controllers/salaryController');
const { requireAuth, requirePasswordChanged, requirePunchIn } = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');

router.use(requireAuth, requirePasswordChanged, requirePunchIn);

// All staff & managers can view their own salary slips
router.get(
  '/my',
  requireRoles('manager', 'reception', 'housekeeping', 'kitchen'),
  salaryController.getMySalaries
);

// Super Admin & Manager read all salary summaries
router.get(
  '/',
  requireRoles('super_admin', 'manager'),
  salaryController.getMonthlySalaries
);

// Slip PDF (Super Admin, Manager, or owning employee)
router.get(
  '/:id/slip',
  requireRoles('super_admin', 'manager', 'reception', 'housekeeping', 'kitchen'),
  salaryController.downloadSalarySlip
);

// Edit draft salary (Super Admin can edit Manager + Employees; Manager can edit non-manager Employees)
router.patch(
  '/:id',
  requireRoles('super_admin', 'manager'),
  validate(salaryController.editSalarySchema),
  salaryController.updateSalaryRecord
);

// Manager & Super Admin recalculate; Manager finalizes/locks month
router.post(
  '/recalculate',
  requireRoles('super_admin', 'manager'),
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
