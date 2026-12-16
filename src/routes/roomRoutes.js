const express = require('express');
const router = express.Router();
const roomController = require('../controllers/roomController');
const { requireAuth, requirePasswordChanged, requirePunchIn } = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');

router.use(requireAuth, requirePasswordChanged, requirePunchIn);

// Read access: Super Admin, Manager, Reception
router.get('/', requireRoles('super_admin', 'manager', 'reception'), roomController.listRooms);
router.get('/:id/history', requireRoles('super_admin', 'manager', 'reception'), roomController.getRoomHistory);

// Write access: Manager ONLY
router.post(
  '/',
  requireRoles('manager'),
  validate(roomController.createRoomSchema),
  roomController.createRoom
);
router.patch(
  '/:id',
  requireRoles('manager'),
  validate(roomController.updateRoomSchema),
  roomController.updateRoom
);

module.exports = router;
