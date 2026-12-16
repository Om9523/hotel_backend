const express = require('express');
const multer = require('multer');
const router = express.Router();
const housekeepingController = require('../controllers/housekeepingController');
const { requireAuth, requirePasswordChanged, requirePunchIn } = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const ApiError = require('../utils/ApiError');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith('image/')) {
      return cb(new ApiError(400, 'Only image files are allowed'));
    }
    cb(null, true);
  },
});

router.use(requireAuth, requirePasswordChanged, requirePunchIn);

router.get(
  '/',
  requireRoles('super_admin', 'manager', 'housekeeping'),
  housekeepingController.listTasks
);
router.get(
  '/:id',
  requireRoles('super_admin', 'manager', 'housekeeping'),
  housekeepingController.getTaskById
);

// Housekeeper actions
router.post(
  '/:id/start',
  requireRoles('housekeeping'),
  housekeepingController.startTask
);
router.post(
  '/:id/photos',
  requireRoles('housekeeping'),
  upload.single('photo'),
  housekeepingController.uploadTaskPhoto
);
router.post(
  '/:id/submit',
  requireRoles('housekeeping'),
  housekeepingController.submitTask
);

// Manager review actions
router.post(
  '/:id/approve',
  requireRoles('manager'),
  housekeepingController.approveTask
);
router.post(
  '/:id/reject',
  requireRoles('manager'),
  validate(housekeepingController.rejectTaskSchema),
  housekeepingController.rejectTask
);

module.exports = router;
