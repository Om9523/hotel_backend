const express = require('express');
const router = express.Router();
const employeeController = require('../controllers/employeeController');
const { requireAuth, requirePasswordChanged, requirePunchIn } = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');

router.use(requireAuth, requirePasswordChanged);

// Staff language preference (EN/HI)
router.patch(
  '/me/language',
  requireRoles('manager', 'reception', 'housekeeping', 'kitchen'),
  validate(employeeController.languageSchema),
  employeeController.updateMyLanguage
);

// Super Admin & Manager read employees (requires punch-in for Manager)
router.use(requirePunchIn);
router.get('/', requireRoles('super_admin', 'manager'), employeeController.listEmployees);
router.get('/:id', requireRoles('super_admin', 'manager'), employeeController.getEmployee);

// Super Admin can update salary rate for both Manager & Employees; Manager for non-manager Employees
router.patch(
  '/:id/salary-rate',
  requireRoles('super_admin', 'manager'),
  validate(employeeController.updateSalaryRateSchema),
  employeeController.updateSalaryRate
);

// ONLY Manager can create or edit general employee profiles
router.post(
  '/',
  requireRoles('manager'),
  validate(employeeController.createEmployeeSchema),
  employeeController.createEmployee
);
router.patch(
  '/:id',
  requireRoles('manager'),
  validate(employeeController.updateEmployeeSchema),
  employeeController.updateEmployee
);

module.exports = router;
