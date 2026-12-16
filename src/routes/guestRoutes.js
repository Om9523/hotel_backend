const express = require('express');
const multer = require('multer');
const router = express.Router();
const guestController = require('../controllers/guestController');
const { requireAuth, requirePasswordChanged, requirePunchIn } = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const ApiError = require('../utils/ApiError');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith('image/') && file.mimetype !== 'application/pdf') {
      return cb(new ApiError(400, 'Only image or PDF identity documents are allowed'));
    }
    cb(null, true);
  },
});

router.use(requireAuth, requirePasswordChanged, requirePunchIn);

router.get('/', requireRoles('super_admin', 'manager', 'reception'), guestController.listGuests);

router.post(
  '/photo-id',
  requireRoles('manager', 'reception'),
  upload.single('photoId'),
  guestController.uploadPhotoId
);

module.exports = router;
