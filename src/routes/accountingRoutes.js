const express = require('express');
const router = express.Router();
const accountingController = require('../controllers/accountingController');
const { requireAuth, requirePasswordChanged, requirePunchIn } = require('../middleware/auth');
const { requireRoles } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');

router.use(requireAuth, requirePasswordChanged, requirePunchIn);

router.get('/', requireRoles('super_admin', 'manager', 'reception'), accountingController.listPayments);
router.post('/', requireRoles('manager', 'reception'), validate(accountingController.createPaymentSchema), accountingController.createPayment);
router.get('/booking/:bookingId', requireRoles('super_admin', 'manager', 'reception'), accountingController.getBookingAccounts);
router.post('/additional-charge', requireRoles('manager', 'reception'), accountingController.addStayCharge);
router.delete('/additional-charge/:stayId/:chargeId', requireRoles('manager', 'reception'), accountingController.removeStayCharge);
router.get('/expenses', requireRoles('super_admin', 'manager', 'reception'), accountingController.listExpenses);
router.post('/expenses', requireRoles('manager', 'reception'), validate(accountingController.createExpenseSchema), accountingController.createExpense);
router.get('/profit-report', requireRoles('super_admin', 'manager'), accountingController.getProfitReport);

module.exports = router;
