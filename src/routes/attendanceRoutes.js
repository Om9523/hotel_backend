const express = require('express');
const router = express.Router();
const attendanceController = require('../controllers/attendanceController');
const { requireAuth, requirePasswordChanged } = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');

router.use(requireAuth, requirePasswordChanged);

// Floor & reception staff punch endpoints
router.get(
  '/my',
  requireRoles('reception', 'housekeeping', 'kitchen'),
  attendanceController.getMyTodayStatus
);
router.post(
  '/punch-in',
  requireRoles('reception', 'housekeeping', 'kitchen'),
  validate(attendanceController.punchSchema),
  attendanceController.punchIn
);
router.post(
  '/punch-out',
  requireRoles('reception', 'housekeeping', 'kitchen'),
  validate(attendanceController.punchSchema),
  attendanceController.punchOut
);

// Management read & correction endpoints
router.get(
  '/',
  requireRoles('super_admin', 'manager'),
  attendanceController.listAttendance
);
router.get(
  '/monthly',
  requireRoles('super_admin', 'manager'),
  attendanceController.getMonthlyMatrix
);
router.put(
  '/correct',
  requireRoles('manager'),
  validate(attendanceController.correctAttendanceSchema),
  attendanceController.correctAttendance
);

module.exports = router;
