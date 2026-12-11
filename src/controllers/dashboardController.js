const Room = require('../models/Room');
const Employee = require('../models/Employee');
const Attendance = require('../models/Attendance');
const HousekeepingTask = require('../models/HousekeepingTask');
const Leave = require('../models/Leave');
const AuditLog = require('../models/AuditLog');
const { toDateString } = require('../utils/dateHelpers');

async function getDashboardSummary(req, res, next) {
  try {
    const today = toDateString(new Date());

    const [rooms, activeEmployees, todayAttendance, pendingReviews, pendingLeaves] =
      await Promise.all([
        Room.find().select('status floor'),
        Employee.countDocuments({ isActive: true }),
        Attendance.find({ date: today }).select('status'),
        HousekeepingTask.find({ status: 'submitted' })
          .populate('roomId', 'roomNumber floor type')
          .populate('acceptedBy', 'name employeeCode')
          .sort({ submittedAt: 1 }),
        Leave.find({ status: 'pending' })
          .populate('employeeId', 'employeeCode name department leaveBalance')
          .sort({ createdAt: 1 }),
      ]);

    const roomCounts = {
      total: rooms.length,
      available: rooms.filter((r) => r.status === 'available').length,
      occupied: rooms.filter((r) => r.status === 'occupied').length,
      cleaning: rooms.filter((r) => r.status === 'cleaning').length,
      ready: rooms.filter((r) => r.status === 'ready').length,
      out_of_order: rooms.filter((r) => r.status === 'out_of_order').length,
    };

    const staffPresentToday = todayAttendance.filter((a) =>
      ['on_time', 'late'].includes(a.status)
    ).length;

    res.json({
      success: true,
      data: {
        roomCounts,
        activeEmployees,
        staffPresentToday,
        pendingReviews,
        pendingLeaves,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function listAuditLogs(req, res, next) {
  try {
    const { action, entityType, search, limit = 100 } = req.query;
    const filter = {};
    if (action) filter.action = action;
    if (entityType) filter.entityType = entityType;
    if (search) {
      const regex = new RegExp(search.trim(), 'i');
      filter.$or = [{ summary: regex }, { actorName: regex }, { action: regex }];
    }

    const logs = await AuditLog.find(filter)
      .sort({ createdAt: -1 })
      .limit(Math.min(Number(limit) || 100, 300));

    res.json({ success: true, data: logs });
  } catch (err) {
    next(err);
  }
}

module.exports = { getDashboardSummary, listAuditLogs };
