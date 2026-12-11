const express = require('express');
const router = express.Router();
const stayController = require('../controllers/stayController');
const { requireAuth, requirePasswordChanged } = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');

router.use(requireAuth, requirePasswordChanged);

router.get(
  '/active',
  requireRoles('super_admin', 'manager', 'reception'),
  stayController.listActiveStays
);

// Check-in & Check-out: Reception & Manager (Super Admin is strictly read-only)
router.post(
  '/check-in',
  requireRoles('reception', 'manager'),
  validate(stayController.checkInSchema),
  stayController.checkIn
);
router.post(
  '/:stayId/check-out',
  requireRoles('reception', 'manager'),
  stayController.checkOut
);

module.exports = router;
