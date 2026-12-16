const express = require('express');
const router = express.Router();
const bookingController = require('../controllers/bookingController');
const { requireAuth, requirePasswordChanged, requirePunchIn } = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');

router.use(requireAuth, requirePasswordChanged, requirePunchIn);

router.get('/availability', requireRoles('super_admin', 'manager', 'reception'), bookingController.getAvailability);
router.get('/', requireRoles('super_admin', 'manager', 'reception'), bookingController.listBookings);
router.post('/', requireRoles('manager', 'reception'), validate(bookingController.createBookingSchema), bookingController.createBooking);
router.get('/:id', requireRoles('super_admin', 'manager', 'reception'), bookingController.getBooking);
router.patch('/:id', requireRoles('manager', 'reception'), validate(bookingController.updateBookingSchema), bookingController.updateBooking);
router.post('/:id/cancel', requireRoles('manager', 'reception'), bookingController.cancelBooking);
router.post('/:id/rooms/:bookingRoomId/cancel', requireRoles('manager', 'reception'), bookingController.cancelBookingRoom);
router.post('/:id/rooms/:bookingRoomId/allocate', requireRoles('manager', 'reception'), bookingController.allocateRoom);
router.patch('/:id/rooms/:bookingRoomId/guests', requireRoles('manager', 'reception'), validate(bookingController.updateRoomGuestsSchema), bookingController.updateRoomGuests);
router.post('/:id/rooms/:bookingRoomId/check-in', requireRoles('manager', 'reception'), validate(bookingController.checkInBookingRoomSchema), bookingController.checkInBookingRoom);

module.exports = router;
