const { z } = require('zod');
const Attendance = require('../models/Attendance');
const Employee = require('../models/Employee');
const Setting = require('../models/Setting');
const env = require('../config/env');
const ApiError = require('../utils/ApiError');
const { toDateString, toMonthString } = require('../utils/dateHelpers');
const { evaluatePunchIn, evaluatePunchOut, resolveShiftWindow } = require('../services/attendanceService');
const { ensureEmployeeForUser, ensureEmployeesForAllStaff } = require('../services/employeeSyncService');
const { uploadBufferToCloudinary } = require('../config/cloudinary');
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

function parseLocationPayload(rawLocation) {
  if (!rawLocation) return {};
  if (typeof rawLocation === 'string') {
    try {
      const parsed = JSON.parse(rawLocation);
      return {
        lat: typeof parsed.lat === 'number' ? parsed.lat : null,
        lng: typeof parsed.lng === 'number' ? parsed.lng : null,
        label: typeof parsed.label === 'string' ? parsed.label : '',
      };
    } catch {
      return { label: rawLocation };
    }
  }
  if (typeof rawLocation === 'object') {
    return {
      lat: typeof rawLocation.lat === 'number' ? rawLocation.lat : null,
      lng: typeof rawLocation.lng === 'number' ? rawLocation.lng : null,
      label: typeof rawLocation.label === 'string' ? rawLocation.label : '',
    };
  }
  return {};
}

async function getMyTodayStatus(req, res, next) {
  try {
    const employee = await ensureEmployeeForUser(req.user);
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
    const employee = await ensureEmployeeForUser(req.user);
    if (!employee || !employee.isActive) {
      throw new ApiError(403, 'Active employee profile not found');
    }

    if (!req.file && env.nodeEnv !== 'test') {
      throw new ApiError(400, 'Please capture your photo before punching in');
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

    let punchInPhotoUrl = '';
    let punchInPhotoPublicId = '';
    if (req.file) {
      const publicId = `punch_${employee.employeeCode}_${anchorDate}_${Date.now()}`;
      const uploaded = await uploadBufferToCloudinary(req.file.buffer, {
        folder: 'hotel-raj-residency/attendance',
        publicId,
      });
      punchInPhotoUrl = uploaded.secure_url;
      punchInPhotoPublicId = uploaded.public_id;
    }

    const location = parseLocationPayload(req.body?.location);

    const record = await Attendance.create({
      employeeId: employee._id,
      userId: req.user._id,
      shiftId: employee.shiftId._id,
      date: anchorDate,
      punchInAt: now,
      punchInLocation: location,
      punchInPhotoUrl,
      punchInPhotoPublicId,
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
    const employee = await ensureEmployeeForUser(req.user);
    if (!employee) {
      throw new ApiError(404, 'Employee profile not found');
    }

    const { anchorDate } = resolveShiftWindow(employee.shiftId, new Date());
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
    if (!req.file && env.nodeEnv !== 'test') {
      throw new ApiError(400, 'Please capture your selfie photo before punching out');
    }

    let punchOutPhotoUrl = '';
    let punchOutPhotoPublicId = '';
    if (req.file) {
      const publicId = `punchout_${employee.employeeCode}_${record.date}_${Date.now()}`;
      const uploaded = await uploadBufferToCloudinary(req.file.buffer, {
        folder: 'hotel-raj-residency/attendance',
        publicId,
      });
      punchOutPhotoUrl = uploaded.secure_url;
      punchOutPhotoPublicId = uploaded.public_id;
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
    record.punchOutLocation = parseLocationPayload(req.body?.location);
    record.punchOutPhotoUrl = punchOutPhotoUrl;
    record.punchOutPhotoPublicId = punchOutPhotoPublicId;
    record.workingMinutes = workingMinutes;
    record.overtimeMinutes = overtimeMinutes;
    await record.save();

    res.json({ success: true, data: record });
  } catch (err) {
    next(err);
  }
}

/**
 * Today's live attendance overview: who came (with selfie photo & location),
 * who is on leave, and who has NOT punched in yet.
 */
async function getTodayOverview(req, res, next) {
  try {
    await ensureEmployeesForAllStaff();
    const date = req.query.date || toDateString(new Date());
    const { department } = req.query;

    const empFilter = { isActive: true };
    if (department) empFilter.department = department;

    const employees = await Employee.find(empFilter)
      .populate('shiftId', 'name code startTime endTime graceMinutes crossesMidnight')
      .sort({ department: 1, name: 1 });

    const records = await Attendance.find({ date })
      .populate({
        path: 'employeeId',
        select: 'employeeCode name department mobile dailyRate shiftId',
        populate: { path: 'shiftId', select: 'name startTime endTime' },
      })
      .populate('shiftId', 'name startTime endTime')
      .populate('correctedBy', 'name employeeCode')
      .sort({ punchInAt: -1, updatedAt: -1 });

    const filteredRecords = department
      ? records.filter((r) => r.employeeId?.department === department)
      : records;

    const recordByEmpId = new Map();
    for (const r of filteredRecords) {
      if (r.employeeId?._id) {
        recordByEmpId.set(r.employeeId._id.toString(), r);
      }
    }

    const presentRecords = filteredRecords.filter((r) => r.status !== 'absent');
    const notPunchedIn = employees.filter((emp) => {
      const rec = recordByEmpId.get(emp._id.toString());
      return !rec || rec.status === 'absent';
    });

    const onTimeCount = filteredRecords.filter((r) => r.status === 'on_time').length;
    const lateCount = filteredRecords.filter((r) => r.status === 'late').length;
    const onLeaveCount = filteredRecords.filter((r) => r.status === 'on_leave').length;

    res.json({
      success: true,
      data: {
        date,
        stats: {
          totalStaff: employees.length,
          presentCount: onTimeCount + lateCount,
          onTimeCount,
          lateCount,
          onLeaveCount,
          notPunchedInCount: notPunchedIn.length,
        },
        presentRecords,
        notPunchedIn,
      },
    });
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
    await ensureEmployeesForAllStaff();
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
  getTodayOverview,
  listAttendance,
  getMonthlyMatrix,
  correctAttendance,
};
