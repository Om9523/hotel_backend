const express = require('express');
const router = express.Router();
const stayController = require('../controllers/stayController');
const { requireAuth, requirePasswordChanged, requirePunchIn } = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');

router.use(requireAuth, requirePasswordChanged, requirePunchIn);

router.get(
  '/active',
  requireRoles('super_admin', 'manager', 'reception'),
  stayController.listActiveStays
);
router.get(
  '/:stayId/folio',
  requireRoles('super_admin', 'manager', 'reception'),
  stayController.getStayFolio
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
