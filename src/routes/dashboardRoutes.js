const express = require('express');
const router = express.Router();
const dashboardController = require('../controllers/dashboardController');
const { requireAuth, requirePasswordChanged, requirePunchIn } = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');

router.use(requireAuth, requirePasswordChanged, requirePunchIn);

router.get(
  '/summary',
  requireRoles('super_admin', 'manager', 'reception'),
  dashboardController.getDashboardSummary
);

router.get(
  '/audit-logs',
  requireRoles('super_admin', 'manager'),
  dashboardController.listAuditLogs
);

module.exports = router;
