const express = require('express');
const router = express.Router();
const notificationController = require('../controllers/notificationController');
const { requireAuth, requirePasswordChanged } = require('../middleware/auth');

router.use(requireAuth, requirePasswordChanged);

router.get('/', notificationController.listMyNotifications);
router.patch('/read-all', notificationController.markAllAsRead);
router.patch('/:id/read', notificationController.markAsRead);

module.exports = router;
