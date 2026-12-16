const express = require('express');
const router = express.Router();
const settingController = require('../controllers/settingController');
const { requireAuth, requirePasswordChanged, requirePunchIn } = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');

router.use(requireAuth, requirePasswordChanged, requirePunchIn);

router.get(
  '/',
  requireRoles('super_admin', 'manager', 'reception'),
  settingController.getSettings
);
router.patch(
  '/',
  requireRoles('manager'),
  validate(settingController.updateSettingsSchema),
  settingController.updateSettings
);

module.exports = router;
