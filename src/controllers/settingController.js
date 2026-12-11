const { z } = require('zod');
const Setting = require('../models/Setting');
const { logAudit } = require('../services/auditService');

const updateSettingsSchema = z.object({
  hotelName: z.string().trim().min(2).optional(),
  defaultCheckOutTime: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:mm format').optional(),
  lateGraceMinutes: z.coerce.number().int().min(0).max(120).optional(),
  lateFreeCount: z.coerce.number().int().min(0).max(31).optional(),
  lateDeductionAmount: z.coerce.number().min(0).optional(),
  overtimeRatePerHour: z.coerce.number().min(0).optional(),
  standardShiftHours: z.coerce.number().min(1).max(16).optional(),
});

async function getSettings(req, res, next) {
  try {
    const config = await Setting.getConfig();
    res.json({ success: true, data: config });
  } catch (err) {
    next(err);
  }
}

async function updateSettings(req, res, next) {
  try {
    const config = await Setting.getConfig();
    Object.assign(config, req.body, { updatedBy: req.user._id });
    await config.save();

    await logAudit({
      actor: req.user,
      action: 'UPDATE_SETTINGS',
      entityType: 'Setting',
      entityId: config._id,
      summary: `${req.user.name} updated hotel & payroll settings`,
      metadata: req.body,
      ipAddress: req.ip,
    });

    res.json({ success: true, data: config });
  } catch (err) {
    next(err);
  }
}

module.exports = { updateSettingsSchema, getSettings, updateSettings };
