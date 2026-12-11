const express = require('express');
const router = express.Router();
const employeeController = require('../controllers/employeeController');
const { requireAuth, requirePasswordChanged } = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');

router.use(requireAuth, requirePasswordChanged);

// Staff language preference (EN/HI)
router.patch(
  '/me/language',
  requireRoles('reception', 'housekeeping', 'kitchen'),
  validate(employeeController.languageSchema),
  employeeController.updateMyLanguage
);

// Super Admin & Manager read employees
router.get('/', requireRoles('super_admin', 'manager'), employeeController.listEmployees);
router.get('/:id', requireRoles('super_admin', 'manager'), employeeController.getEmployee);

// ONLY Manager can create or edit employee profiles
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
