const { z } = require('zod');
const Attendance = require('../models/Attendance');
const Employee = require('../models/Employee');
const Setting = require('../models/Setting');
const ApiError = require('../utils/ApiError');
const { toDateString, toMonthString } = require('../utils/dateHelpers');
const { evaluatePunchIn, evaluatePunchOut, resolveShiftWindow } = require('../services/attendanceService');
const { logAudit } = require('../services/auditService');

const punchSchema = z.object({
  location: z
    .object({
      lat: z.number().nullable().optional(),
      lng: z.number().nullable().optional(),
      label: z.string().optional(),
    })
    .optional(),
});

const correctAttendanceSchema = z.object({
  employeeId: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(['on_time', 'late', 'absent', 'on_leave']),
  punchInAt: z.string().nullable().optional(),
  punchOutAt: z.string().nullable().optional(),
  lateMinutes: z.coerce.number().min(0).optional(),
  overtimeMinutes: z.coerce.number().min(0).optional(),
  reason: z.string().trim().min(5, 'Correction reason is required (min 5 chars)'),
});

async function getMyTodayStatus(req, res, next) {
  try {
    const employee = await Employee.findOne({ userId: req.user._id }).populate('shiftId');
    if (!employee) {
      throw new ApiError(404, 'Employee profile not found');
    }

    const { anchorDate } = resolveShiftWindow(employee.shiftId, new Date());
    const todayRecord = await Attendance.findOne({
      employeeId: employee._id,
      date: anchorDate,
    });

    const recent = await Attendance.find({ employeeId: employee._id })
      .sort({ date: -1 })
      .limit(14);

    res.json({
      success: true,
      data: {
        employee,
        shiftDate: anchorDate,
        todayRecord,
        recent,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function punchIn(req, res, next) {
  try {
    const employee = await Employee.findOne({ userId: req.user._id }).populate('shiftId');
    if (!employee || !employee.isActive) {
      throw new ApiError(403, 'Active employee profile not found');
    }

    const config = await Setting.getConfig();
    const now = new Date();
    const { anchorDate, status, lateMinutes } = evaluatePunchIn(
      employee.shiftId,
      now,
      config.lateGraceMinutes
    );

    const existing = await Attendance.findOne({
      employeeId: employee._id,
      date: anchorDate,
    });

    if (existing) {
      if (existing.status === 'on_leave') {
        throw new ApiError(400, 'You are marked On Leave for this shift date');
      }
      throw new ApiError(409, `Already punched in for shift date ${anchorDate}`);
    }

    const record = await Attendance.create({
      employeeId: employee._id,
      userId: req.user._id,
      shiftId: employee.shiftId._id,
      date: anchorDate,
      punchInAt: now,
      punchInLocation: req.body?.location || {},
      status,
      lateMinutes,
    });

    res.status(201).json({ success: true, data: record });
  } catch (err) {
    next(err);
  }
}

async function punchOut(req, res, next) {
  try {
    const employee = await Employee.findOne({ userId: req.user._id }).populate('shiftId');
    if (!employee) {
      throw new ApiError(404, 'Employee profile not found');
    }

    const { anchorDate } = resolveShiftWindow(employee.shiftId, new Date());
    // Find open punch-in on current shift anchor date or most recent unclosed record
    let record = await Attendance.findOne({
      employeeId: employee._id,
      date: anchorDate,
      punchInAt: { $ne: null },
    });

    if (!record) {
      record = await Attendance.findOne({
        employeeId: employee._id,
        punchInAt: { $ne: null },
        punchOutAt: null,
      }).sort({ date: -1 });
    }

    if (!record) {
      throw new ApiError(400, 'No active punch-in found. Please punch in first.');
    }
    if (record.punchOutAt) {
      throw new ApiError(409, 'Already punched out for this shift');
    }

    const config = await Setting.getConfig();
    const now = new Date();
    const { workingMinutes, overtimeMinutes } = evaluatePunchOut(
      employee.shiftId,
      record.punchInAt,
      now,
      config.standardShiftHours
    );

    record.punchOutAt = now;
    record.punchOutLocation = req.body?.location || {};
    record.workingMinutes = workingMinutes;
    record.overtimeMinutes = overtimeMinutes;
    await record.save();

    res.json({ success: true, data: record });
  } catch (err) {
    next(err);
  }
}

async function listAttendance(req, res, next) {
  try {
    const { date, month, employeeId, department } = req.query;
    const filter = {};
    if (date) {
      filter.date = date;
    } else if (month) {
      filter.date = new RegExp(`^${month}`);
    } else {
      filter.date = toDateString(new Date());
    }

    if (employeeId) filter.employeeId = employeeId;

    let records = await Attendance.find(filter)
      .populate({
        path: 'employeeId',
        select: 'employeeCode name department mobile dailyRate shiftId',
        populate: { path: 'shiftId', select: 'name startTime endTime' },
      })
      .populate('shiftId', 'name startTime endTime')
      .populate('correctedBy', 'name employeeCode')
      .sort({ date: -1, createdAt: -1 });

    if (department) {
      records = records.filter((r) => r.employeeId?.department === department);
    }

    res.json({ success: true, data: records });
  } catch (err) {
    next(err);
  }
}

async function getMonthlyMatrix(req, res, next) {
  try {
    const month = req.query.month || toMonthString(new Date());
    const employees = await Employee.find({ isActive: true })
      .populate('shiftId', 'name startTime endTime')
      .sort({ department: 1, name: 1 });

    const records = await Attendance.find({
      date: new RegExp(`^${month}`),
    });

    const byEmp = {};
    for (const rec of records) {
      const id = rec.employeeId.toString();
      if (!byEmp[id]) byEmp[id] = [];
      byEmp[id].push(rec);
    }

    const summary = employees.map((emp) => {
      const empRecs = byEmp[emp._id.toString()] || [];
      return {
        employee: emp,
        records: empRecs,
        stats: {
          onTime: empRecs.filter((r) => r.status === 'on_time').length,
          late: empRecs.filter((r) => r.status === 'late').length,
          absent: empRecs.filter((r) => r.status === 'absent').length,
          onLeave: empRecs.filter((r) => r.status === 'on_leave').length,
          totalWorkingHours: Number(
            (empRecs.reduce((s, r) => s + (r.workingMinutes || 0), 0) / 60).toFixed(2)
          ),
          totalOvertimeHours: Number(
            (empRecs.reduce((s, r) => s + (r.overtimeMinutes || 0), 0) / 60).toFixed(2)
          ),
        },
      };
    });

    res.json({ success: true, data: { month, summary } });
  } catch (err) {
    next(err);
  }
}

async function correctAttendance(req, res, next) {
  try {
    const {
      employeeId,
      date,
      status,
      punchInAt,
      punchOutAt,
      lateMinutes,
      overtimeMinutes,
      reason,
    } = req.body;

    const employee = await Employee.findById(employeeId).populate('shiftId');
    if (!employee) throw new ApiError(404, 'Employee not found');

    const config = await Setting.getConfig();
    const pIn = punchInAt ? new Date(punchInAt) : null;
    const pOut = punchOutAt ? new Date(punchOutAt) : null;

    let workingMinutes = 0;
    let calcOvertime = overtimeMinutes ?? 0;
    if (pIn && pOut && pOut > pIn) {
      const evaluated = evaluatePunchOut(
        employee.shiftId,
        pIn,
        pOut,
        config.standardShiftHours
      );
      workingMinutes = evaluated.workingMinutes;
      if (overtimeMinutes === undefined) {
        calcOvertime = evaluated.overtimeMinutes;
      }
    }

    const record = await Attendance.findOneAndUpdate(
      { employeeId: employee._id, date },
      {
        employeeId: employee._id,
        userId: employee.userId,
        shiftId: employee.shiftId._id,
        date,
        status,
        punchInAt: pIn,
        punchOutAt: pOut,
        lateMinutes: lateMinutes ?? 0,
        workingMinutes,
        overtimeMinutes: calcOvertime,
        isManualCorrection: true,
        correctionReason: reason,
        correctedBy: req.user._id,
      },
      { new: true, upsert: true }
    );

    await logAudit({
      actor: req.user,
      action: 'CORRECT_ATTENDANCE',
      entityType: 'Attendance',
      entityId: record._id,
      summary: `${req.user.name} corrected attendance for ${employee.employeeCode} (${employee.name}) on ${date} -> ${status}`,
      metadata: { reason, status, date },
      ipAddress: req.ip,
    });

    res.json({ success: true, data: record });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  punchSchema,
  correctAttendanceSchema,
  getMyTodayStatus,
  punchIn,
  punchOut,
  listAttendance,
  getMonthlyMatrix,
  correctAttendance,
};
