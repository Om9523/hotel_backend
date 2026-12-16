const express = require('express');
const router = express.Router();
const leaveController = require('../controllers/leaveController');
const { requireAuth, requirePasswordChanged, requirePunchIn } = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');

router.use(requireAuth, requirePasswordChanged, requirePunchIn);

// Employees read own leaves; Super Admin & Manager read all
router.get(
  '/',
  requireRoles('super_admin', 'manager', 'reception', 'housekeeping', 'kitchen'),
  leaveController.listLeaves
);

// Staff submit leave requests
router.post(
  '/',
  requireRoles('reception', 'housekeeping', 'kitchen'),
  validate(leaveController.createLeaveSchema),
  leaveController.applyLeave
);

// Manager approves or rejects
router.post(
  '/:id/approve',
  requireRoles('manager'),
  validate(leaveController.reviewLeaveSchema),
  leaveController.approveLeave
);
router.post(
  '/:id/reject',
  requireRoles('manager'),
  validate(leaveController.reviewLeaveSchema),
  leaveController.rejectLeave
);

module.exports = router;
