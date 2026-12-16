const express = require('express');
const router = express.Router();
const userController = require('../controllers/userController');
const { requireAuth, requirePasswordChanged, requirePunchIn } = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');

router.use(requireAuth, requirePasswordChanged, requirePunchIn);

// Super Admin & Manager can read users list
router.get('/', requireRoles('super_admin', 'manager'), userController.listUsers);

// ONLY Super Admin can create Manager (Admin) accounts
router.post(
  '/managers',
  requireRoles('super_admin'),
  validate(userController.createManagerSchema),
  userController.createManager
);

// Manager creates Tour & Travels staff accounts (no hotel shift/attendance required)
router.post(
  '/tour-staff',
  requireRoles('manager'),
  validate(userController.createTourStaffSchema),
  userController.createTourStaff
);

// ONLY Manager can reset employee passwords (Super Admin is strictly read-only)
router.post(
  '/:id/reset-password',
  requireRoles('manager'),
  validate(userController.resetPasswordSchema),
  userController.resetUserPassword
);

module.exports = router;
