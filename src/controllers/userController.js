const { z } = require('zod');
const User = require('../models/User');
const ApiError = require('../utils/ApiError');
const { logAudit } = require('../services/auditService');

const createManagerSchema = z.object({
  employeeCode: z.string().trim().min(3).max(20).optional(),
  name: z.string().trim().min(2, 'Name is required'),
  email: z.string().trim().email('Valid email is required').optional().or(z.literal('')),
  mobile: z.string().trim().regex(/^[6-9]\d{9}$|^\d{10}$/, 'Valid 10-digit mobile number is required'),
  temporaryPassword: z.string().min(6, 'Temporary password must be at least 6 characters'),
});

const resetPasswordSchema = z.object({
  temporaryPassword: z.string().min(6, 'Temporary password must be at least 6 characters'),
});

async function listUsers(req, res, next) {
  try {
    const { role, isActive, search } = req.query;
    const filter = {};
    if (role) filter.role = role;
    if (isActive !== undefined && isActive !== '') {
      filter.isActive = isActive === 'true';
    }
    if (search) {
      const regex = new RegExp(search.trim(), 'i');
      filter.$or = [
        { name: regex },
        { employeeCode: regex },
        { mobile: regex },
        { email: regex },
      ];
    }

    const users = await User.find(filter)
      .sort({ createdAt: -1 })
      .populate('createdBy', 'name employeeCode');

    res.json({ success: true, data: users });
  } catch (err) {
    next(err);
  }
}

async function createManager(req, res, next) {
  try {
    const { employeeCode, name, email, mobile, temporaryPassword } = req.body;

    let code = employeeCode?.toUpperCase();
    if (!code) {
      const count = await User.countDocuments({ role: 'manager' });
      code = `MGR-${String(count + 1).padStart(3, '0')}`;
    }

    const existing = await User.findOne({
      $or: [
        { employeeCode: code },
        { mobile },
        ...(email ? [{ email: email.toLowerCase() }] : []),
      ],
    });
    if (existing) {
      throw new ApiError(409, 'A user with this Employee ID, mobile, or email already exists');
    }

    const passwordHash = await User.hashPassword(temporaryPassword);
    const manager = await User.create({
      employeeCode: code,
      name,
      email: email ? email.toLowerCase() : undefined,
      mobile,
      passwordHash,
      role: 'manager',
      isActive: true,
      mustChangePassword: true,
      createdBy: req.user._id,
    });

    await logAudit({
      actor: req.user,
      action: 'CREATE_MANAGER',
      entityType: 'User',
      entityId: manager._id,
      summary: `Super Admin created Manager account ${manager.employeeCode} (${manager.name})`,
      metadata: { role: 'manager', mobile: manager.mobile },
      ipAddress: req.ip,
    });

    const sanitized = manager.toObject();
    delete sanitized.passwordHash;
    delete sanitized.refreshTokenHash;

    res.status(201).json({ success: true, data: sanitized });
  } catch (err) {
    next(err);
  }
}

async function resetUserPassword(req, res, next) {
  try {
    const { id } = req.params;
    const { temporaryPassword } = req.body;

    const target = await User.findById(id);
    if (!target) {
      throw new ApiError(404, 'User not found');
    }
    if (target.role === 'super_admin') {
      throw new ApiError(403, 'Cannot reset Super Admin password');
    }

    target.passwordHash = await User.hashPassword(temporaryPassword);
    target.mustChangePassword = true;
    target.refreshTokenHash = null;
    await target.save();

    await logAudit({
      actor: req.user,
      action: 'RESET_PASSWORD',
      entityType: 'User',
      entityId: target._id,
      summary: `${req.user.name} reset password for ${target.employeeCode} (${target.name})`,
      ipAddress: req.ip,
    });

    res.json({
      success: true,
      message: `Password reset for ${target.name}. They must change it on next login.`,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createManagerSchema,
  resetPasswordSchema,
  listUsers,
  createManager,
  resetUserPassword,
};
