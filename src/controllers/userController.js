const { z } = require('zod');
const User = require('../models/User');
const ApiError = require('../utils/ApiError');
const { logAudit } = require('../services/auditService');
const { ensureEmployeeForUser } = require('../services/employeeSyncService');

const createManagerSchema = z.object({
  employeeCode: z.string().trim().min(3).max(20).optional(),
  name: z.string().trim().min(2, 'Name is required'),
  email: z.string().trim().email('Valid email is required').optional().or(z.literal('')),
  mobile: z.string().trim().regex(/^[6-9]\d{9}$|^\d{10}$/, 'Valid 10-digit mobile number is required'),
  temporaryPassword: z.string().min(6, 'Temporary password must be at least 6 characters'),
  dailyRate: z.coerce.number().min(1).optional(),
  shiftId: z.string().optional(),
});

const createTourStaffSchema = z.object({
  employeeCode: z.string().trim().min(3).max(20).optional(),
  name: z.string().trim().min(2, 'Name is required'),
  email: z.string().trim().email('Valid email is required').optional().or(z.literal('')),
  mobile: z.string().trim().regex(/^[6-9]\d{9}$|^\d{10}$/, 'Valid 10-digit mobile number is required'),
  role: z.enum(['sales_agent', 'operations', 'accounts']),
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
    const { employeeCode, name, email, mobile, temporaryPassword, dailyRate, shiftId } = req.body;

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

    await ensureEmployeeForUser(manager, {
      dailyRate: dailyRate ?? 1800,
      shiftId: shiftId || null,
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

const TOUR_ROLE_PREFIX = {
  sales_agent: 'SLS',
  operations: 'OPS',
  accounts: 'ACC',
};

/**
 * Create a Tour & Travels staff user (sales_agent, operations, accounts).
 * Tour staff do not participate in hotel shift/attendance/payroll records.
 */
async function createTourStaff(req, res, next) {
  try {
    const { employeeCode, name, email, mobile, role, temporaryPassword } = req.body;
    let code = employeeCode?.toUpperCase();
    if (!code) {
      const count = await User.countDocuments({ role });
      code = `${TOUR_ROLE_PREFIX[role]}-${String(count + 1).padStart(3, '0')}`;
    }

    const existing = await User.findOne({
      $or: [
        { employeeCode: code },
        { mobile },
        ...(email ? [{ email: email.toLowerCase() }] : []),
      ],
    });
    if (existing) {
      throw new ApiError(409, 'A user with this ID, mobile, or email already exists');
    }

    const passwordHash = await User.hashPassword(temporaryPassword);
    const staffUser = await User.create({
      employeeCode: code,
      name,
      email: email ? email.toLowerCase() : undefined,
      mobile,
      passwordHash,
      role,
      isActive: true,
      mustChangePassword: true,
      createdBy: req.user._id,
    });

    await logAudit({
      actor: req.user,
      action: 'CREATE_TOUR_STAFF',
      entityType: 'User',
      entityId: staffUser._id,
      summary: `${req.user.name} created Tour & Travels account ${staffUser.employeeCode} (${staffUser.name} · ${role})`,
      metadata: { role, mobile: staffUser.mobile },
      ipAddress: req.ip,
    });

    const sanitized = staffUser.toObject();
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
  createTourStaffSchema,
  resetPasswordSchema,
  listUsers,
  createManager,
  createTourStaff,
  resetUserPassword,
};
