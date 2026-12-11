const { z } = require('zod');
const Leave = require('../models/Leave');
const Employee = require('../models/Employee');
const Attendance = require('../models/Attendance');
const ApiError = require('../utils/ApiError');
const { enumerateDates } = require('../utils/dateHelpers');
const { createNotification } = require('../services/notificationService');
const { logAudit } = require('../services/auditService');

const createLeaveSchema = z.object({
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid fromDate'),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid toDate'),
  type: z.enum(['paid', 'casual', 'sick', 'unpaid']),
  reason: z.string().trim().min(5, 'Reason is required (min 5 characters)'),
});

const reviewLeaveSchema = z.object({
  comment: z.string().trim().optional().default(''),
});

async function listLeaves(req, res, next) {
  try {
    const { status, employeeId } = req.query;
    const filter = {};
    if (status) filter.status = status;

    if (['reception', 'housekeeping', 'kitchen'].includes(req.user.role)) {
      filter.userId = req.user._id;
    } else if (employeeId) {
      filter.employeeId = employeeId;
    }

    const leaves = await Leave.find(filter)
      .populate('employeeId', 'employeeCode name department leaveBalance dailyRate')
      .populate('reviewedBy', 'name employeeCode')
      .sort({ createdAt: -1 });

    res.json({ success: true, data: leaves });
  } catch (err) {
    next(err);
  }
}

async function applyLeave(req, res, next) {
  try {
    const { fromDate, toDate, type, reason } = req.body;
    if (toDate < fromDate) {
      throw new ApiError(400, 'To Date cannot be earlier than From Date');
    }

    const employee = await Employee.findOne({ userId: req.user._id });
    if (!employee || !employee.isActive) {
      throw new ApiError(403, 'Active employee profile not found');
    }

    const dates = enumerateDates(fromDate, toDate);
    const daysCount = dates.length;

    if (type !== 'unpaid' && employee.leaveBalance < daysCount) {
      throw new ApiError(
        400,
        `Insufficient leave balance (${employee.leaveBalance} remaining, requested ${daysCount} days). Choose "unpaid" leave or fewer days.`
      );
    }

    const leave = await Leave.create({
      employeeId: employee._id,
      userId: req.user._id,
      fromDate,
      toDate,
      daysCount,
      type,
      reason,
      status: 'pending',
    });

    await logAudit({
      actor: req.user,
      action: 'LEAVE_REQUESTED',
      entityType: 'Leave',
      entityId: leave._id,
      summary: `${employee.name} requested ${daysCount} day(s) ${type} leave (${fromDate} to ${toDate})`,
      ipAddress: req.ip,
    });

    await createNotification({
      targetRole: 'manager',
      type: 'leave_requested',
      title: `Leave request from ${employee.name}`,
      message: `${employee.name} (${employee.department}) requested ${daysCount} day(s) of ${type} leave (${fromDate} to ${toDate}).`,
      entityType: 'Leave',
      entityId: leave._id,
    });

    const populated = await Leave.findById(leave._id).populate(
      'employeeId',
      'employeeCode name department leaveBalance'
    );
    res.status(201).json({ success: true, data: populated });
  } catch (err) {
    next(err);
  }
}

async function approveLeave(req, res, next) {
  try {
    const leave = await Leave.findById(req.params.id);
    if (!leave) throw new ApiError(404, 'Leave request not found');
    if (leave.status !== 'pending') {
      throw new ApiError(400, `Leave request is already ${leave.status}`);
    }

    const employee = await Employee.findById(leave.employeeId);
    if (!employee) throw new ApiError(404, 'Employee not found');

    const isPaid = leave.type !== 'unpaid';
    if (isPaid) {
      if (employee.leaveBalance < leave.daysCount) {
        throw new ApiError(
          400,
          `Employee leave balance (${employee.leaveBalance}) is less than ${leave.daysCount} days`
        );
      }
      employee.leaveBalance -= leave.daysCount;
      await employee.save();
    }

    // Mark attendance records for every date in the leave range as on_leave
    const dates = enumerateDates(leave.fromDate, leave.toDate);
    for (const date of dates) {
      await Attendance.findOneAndUpdate(
        { employeeId: employee._id, date },
        {
          employeeId: employee._id,
          userId: employee.userId,
          shiftId: employee.shiftId,
          date,
          status: 'on_leave',
          isPaidLeave: isPaid,
          lateMinutes: 0,
          workingMinutes: 0,
          overtimeMinutes: 0,
        },
        { upsert: true, new: true }
      );
    }

    leave.status = 'approved';
    leave.reviewedBy = req.user._id;
    leave.reviewComment = req.body.comment || '';
    leave.reviewedAt = new Date();
    await leave.save();

    await logAudit({
      actor: req.user,
      action: 'LEAVE_APPROVED',
      entityType: 'Leave',
      entityId: leave._id,
      summary: `${req.user.name} approved ${leave.daysCount} day(s) ${leave.type} leave for ${employee.name}`,
      metadata: { fromDate: leave.fromDate, toDate: leave.toDate, isPaid },
      ipAddress: req.ip,
    });

    await createNotification({
      recipientId: employee.userId,
      type: 'leave_approved',
      title: 'Leave request approved',
      message: `Your ${leave.type} leave (${leave.fromDate} to ${leave.toDate}) has been approved.${
        leave.reviewComment ? ` Note: ${leave.reviewComment}` : ''
      }`,
      entityType: 'Leave',
      entityId: leave._id,
    });

    const populated = await Leave.findById(leave._id)
      .populate('employeeId', 'employeeCode name department leaveBalance')
      .populate('reviewedBy', 'name employeeCode');

    res.json({ success: true, data: populated });
  } catch (err) {
    next(err);
  }
}

async function rejectLeave(req, res, next) {
  try {
    const leave = await Leave.findById(req.params.id);
    if (!leave) throw new ApiError(404, 'Leave request not found');
    if (leave.status !== 'pending') {
      throw new ApiError(400, `Leave request is already ${leave.status}`);
    }

    const employee = await Employee.findById(leave.employeeId);
    leave.status = 'rejected';
    leave.reviewedBy = req.user._id;
    leave.reviewComment = req.body.comment || '';
    leave.reviewedAt = new Date();
    await leave.save();

    await logAudit({
      actor: req.user,
      action: 'LEAVE_REJECTED',
      entityType: 'Leave',
      entityId: leave._id,
      summary: `${req.user.name} rejected leave request for ${employee?.name || 'Employee'}`,
      metadata: { comment: leave.reviewComment },
      ipAddress: req.ip,
    });

    if (employee) {
      await createNotification({
        recipientId: employee.userId,
        type: 'leave_rejected',
        title: 'Leave request rejected',
        message: `Your leave (${leave.fromDate} to ${leave.toDate}) was rejected.${
          leave.reviewComment ? ` Reason: ${leave.reviewComment}` : ''
        }`,
        entityType: 'Leave',
        entityId: leave._id,
      });
    }

    const populated = await Leave.findById(leave._id)
      .populate('employeeId', 'employeeCode name department leaveBalance')
      .populate('reviewedBy', 'name employeeCode');

    res.json({ success: true, data: populated });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createLeaveSchema,
  reviewLeaveSchema,
  listLeaves,
  applyLeave,
  approveLeave,
  rejectLeave,
};
