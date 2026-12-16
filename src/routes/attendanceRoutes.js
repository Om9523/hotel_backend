const express = require('express');
const multer = require('multer');
const router = express.Router();
const attendanceController = require('../controllers/attendanceController');
const { requireAuth, requirePasswordChanged, requirePunchIn } = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const ApiError = require('../utils/ApiError');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith('image/')) {
      return cb(new ApiError(400, 'Only image files are allowed for attendance photo'));
    }
    cb(null, true);
  },
});

router.use(requireAuth, requirePasswordChanged);

// All staff & managers (everyone except Super Admin) punch endpoints
router.get(
  '/my',
  requireRoles('manager', 'reception', 'housekeeping', 'kitchen'),
  attendanceController.getMyTodayStatus
);
router.post(
  '/punch-in',
  requireRoles('manager', 'reception', 'housekeeping', 'kitchen'),
  upload.single('photo'),
  attendanceController.punchIn
);
router.post(
  '/punch-out',
  requireRoles('manager', 'reception', 'housekeeping', 'kitchen'),
  upload.single('photo'),
  attendanceController.punchOut
);

// Management read & correction endpoints (requires punch-in for Manager; Super Admin exempt)
router.use(requirePunchIn);
router.get(
  '/today',
  requireRoles('super_admin', 'manager'),
  attendanceController.getTodayOverview
);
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
