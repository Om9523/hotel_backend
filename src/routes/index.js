const express = require('express');
const router = express.Router();

const authRoutes = require('./authRoutes');
const userRoutes = require('./userRoutes');
const employeeRoutes = require('./employeeRoutes');
const roomRoutes = require('./roomRoutes');
const stayRoutes = require('./stayRoutes');
const housekeepingRoutes = require('./housekeepingRoutes');
const shiftRoutes = require('./shiftRoutes');
const attendanceRoutes = require('./attendanceRoutes');
const leaveRoutes = require('./leaveRoutes');
const salaryRoutes = require('./salaryRoutes');
const settingRoutes = require('./settingRoutes');
const notificationRoutes = require('./notificationRoutes');
const dashboardRoutes = require('./dashboardRoutes');
const vendorRoutes = require('./vendorRoutes');
const bookingRoutes = require('./bookingRoutes');
const accountingRoutes = require('./accountingRoutes');
const guestRoutes = require('./guestRoutes');
const tourRoutes = require('./tour');

router.get('/health', (req, res) => {
  res.json({ success: true, status: 'ok', service: 'hotel-raj-residency-api' });
});

router.use('/auth', authRoutes);
router.use('/users', userRoutes);
router.use('/employees', employeeRoutes);
router.use('/rooms', roomRoutes);
router.use('/stays', stayRoutes);
router.use('/housekeeping', housekeepingRoutes);
router.use('/shifts', shiftRoutes);
router.use('/attendance', attendanceRoutes);
router.use('/leaves', leaveRoutes);
router.use('/salaries', salaryRoutes);
router.use('/settings', settingRoutes);
router.use('/notifications', notificationRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/vendors', vendorRoutes);
router.use('/bookings', bookingRoutes);
router.use('/accounting', accountingRoutes);
router.use('/guests', guestRoutes);
router.use('/tour', tourRoutes);

module.exports = router;
