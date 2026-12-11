const { z } = require('zod');
const Shift = require('../models/Shift');
const ApiError = require('../utils/ApiError');
const { parseTimeToMinutes } = require('../utils/dateHelpers');
const { logAudit } = require('../services/auditService');

const shiftSchema = z.object({
  name: z.string().trim().min(2, 'Shift name is required'),
  code: z.string().trim().min(2).max(15).optional(),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:mm format'),
  endTime: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:mm format'),
  graceMinutes: z.coerce.number().int().min(0).max(180).default(15),
  isActive: z.boolean().optional().default(true),
});

async function listShifts(req, res, next) {
  try {
    const shifts = await Shift.find().sort({ startTime: 1 });
    res.json({ success: true, data: shifts });
  } catch (err) {
    next(err);
  }
}

async function createShift(req, res, next) {
  try {
    const { name, code, startTime, endTime, graceMinutes, isActive } = req.body;
    const startMin = parseTimeToMinutes(startTime);
    const endMin = parseTimeToMinutes(endTime);
    const crossesMidnight = endMin <= startMin;

    const finalCode = (code || name.slice(0, 4)).toUpperCase();
    const shift = await Shift.create({
      name,
      code: finalCode,
      startTime,
      endTime,
      crossesMidnight,
      graceMinutes,
      isActive,
    });

    await logAudit({
      actor: req.user,
      action: 'CREATE_SHIFT',
      entityType: 'Shift',
      entityId: shift._id,
      summary: `${req.user.name} created shift ${shift.name} (${startTime}–${endTime}, grace ${graceMinutes}m)`,
      ipAddress: req.ip,
    });

    res.status(201).json({ success: true, data: shift });
  } catch (err) {
    next(err);
  }
}

async function updateShift(req, res, next) {
  try {
    const shift = await Shift.findById(req.params.id);
    if (!shift) throw new ApiError(404, 'Shift not found');

    Object.assign(shift, req.body);
    const startMin = parseTimeToMinutes(shift.startTime);
    const endMin = parseTimeToMinutes(shift.endTime);
    shift.crossesMidnight = endMin <= startMin;
    await shift.save();

    await logAudit({
      actor: req.user,
      action: 'UPDATE_SHIFT',
      entityType: 'Shift',
      entityId: shift._id,
      summary: `${req.user.name} updated shift ${shift.name}`,
      metadata: req.body,
      ipAddress: req.ip,
    });

    res.json({ success: true, data: shift });
  } catch (err) {
    next(err);
  }
}

module.exports = { shiftSchema, listShifts, createShift, updateShift };
