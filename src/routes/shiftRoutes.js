const express = require('express');
const router = express.Router();
const shiftController = require('../controllers/shiftController');
const { requireAuth, requirePasswordChanged, requirePunchIn } = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');

router.use(requireAuth, requirePasswordChanged, requirePunchIn);

router.get(
  '/',
  requireRoles('super_admin', 'manager', 'reception', 'housekeeping', 'kitchen'),
  shiftController.listShifts
);
router.post(
  '/',
  requireRoles('manager'),
  validate(shiftController.shiftSchema),
  shiftController.createShift
);
router.patch(
  '/:id',
  requireRoles('manager'),
  validate(shiftController.shiftSchema.partial()),
  shiftController.updateShift
);

module.exports = router;
