const express = require('express');
const router = express.Router();
const vendorController = require('../controllers/vendorController');
const { requireAuth, requirePasswordChanged, requirePunchIn } = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');

router.use(requireAuth, requirePasswordChanged, requirePunchIn);

router.get('/', requireRoles('super_admin', 'manager', 'reception'), vendorController.listVendors);
router.post('/', requireRoles('manager'), validate(vendorController.vendorSchema), vendorController.createVendor);
router.patch('/:id', requireRoles('manager'), validate(vendorController.vendorSchema.partial()), vendorController.updateVendor);
router.get('/:id/bookings', requireRoles('super_admin', 'manager', 'reception'), vendorController.getVendorBookings);

module.exports = router;
