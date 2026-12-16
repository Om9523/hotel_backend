const { z } = require('zod');
const User = require('../models/User');
const Employee = require('../models/Employee');
const Shift = require('../models/Shift');
const ApiError = require('../utils/ApiError');
const { logAudit } = require('../services/auditService');
const { ensureEmployeesForAllStaff } = require('../services/employeeSyncService');

const createEmployeeSchema = z.object({
  employeeCode: z.string().trim().min(3).max(20).optional(),
  name: z.string().trim().min(2, 'Name is required'),
  mobile: z.string().trim().regex(/^\d{10}$/, 'Valid 10-digit mobile number is required'),
  email: z.string().trim().email().optional().or(z.literal('')),
  role: z.enum(['reception', 'housekeeping', 'kitchen']),
  shiftId: z.string().min(1, 'Assigned shift is required'),
  dailyRate: z.coerce.number().min(1, 'Daily salary rate must be greater than 0'),
  leaveBalance: z.coerce.number().min(0).default(12),
  temporaryPassword: z.string().min(6, 'Temporary password must be at least 6 characters'),
  isActive: z.boolean().optional().default(true),
});

const updateEmployeeSchema = z.object({
  name: z.string().trim().min(2).optional(),
  mobile: z.string().trim().regex(/^\d{10}$/).optional(),
  role: z.enum(['reception', 'housekeeping', 'kitchen']).optional(),
  shiftId: z.string().min(1).optional(),
  dailyRate: z.coerce.number().min(1).optional(),
  leaveBalance: z.coerce.number().min(0).optional(),
  isActive: z.boolean().optional(),
});

const languageSchema = z.object({
  preferredLanguage: z.enum(['en', 'hi']),
});

const updateSalaryRateSchema = z.object({
  dailyRate: z.coerce.number().min(1, 'Daily salary rate must be greater than 0'),
});

const ROLE_PREFIX = {
  manager: 'MGR',
  reception: 'REC',
  housekeeping: 'HKP',
  kitchen: 'KIT',
};

async function listEmployees(req, res, next) {
  try {
    await ensureEmployeesForAllStaff();
    const { department, isActive, search } = req.query;
    const filter = {};
    if (department) filter.department = department;
    if (isActive !== undefined && isActive !== '') {
      filter.isActive = isActive === 'true';
    }
    if (search) {
      const regex = new RegExp(search.trim(), 'i');
      filter.$or = [{ name: regex }, { employeeCode: regex }, { mobile: regex }];
    }

    const employees = await Employee.find(filter)
      .populate('shiftId', 'name code startTime endTime graceMinutes crossesMidnight')
      .populate('userId', 'role isActive mustChangePassword lastLoginAt email')
      .sort({ createdAt: -1 });

    res.json({ success: true, data: employees });
  } catch (err) {
    next(err);
  }
}

async function getEmployee(req, res, next) {
  try {
    const employee = await Employee.findById(req.params.id)
      .populate('shiftId')
      .populate('userId', 'role isActive mustChangePassword lastLoginAt email');

    if (!employee) {
      throw new ApiError(404, 'Employee not found');
    }
    res.json({ success: true, data: employee });
  } catch (err) {
    next(err);
  }
}

async function createEmployee(req, res, next) {
  try {
    const {
      employeeCode,
      name,
      mobile,
      email,
      role,
      shiftId,
      dailyRate,
      leaveBalance,
      temporaryPassword,
      isActive,
    } = req.body;

    const shift = await Shift.findById(shiftId);
    if (!shift) {
      throw new ApiError(400, 'Selected shift does not exist');
    }

    let code = employeeCode?.toUpperCase();
    if (!code) {
      const prefix = ROLE_PREFIX[role];
      const count = await Employee.countDocuments({ department: role });
      code = `${prefix}-${String(count + 1).padStart(3, '0')}`;
    }

    const existingUser = await User.findOne({
      $or: [
        { employeeCode: code },
        { mobile },
        ...(email ? [{ email: email.toLowerCase() }] : []),
      ],
    });
    if (existingUser) {
      throw new ApiError(409, 'Employee ID, mobile, or email already registered');
    }

    const passwordHash = await User.hashPassword(temporaryPassword);
    const user = await User.create({
      employeeCode: code,
      name,
      email: email ? email.toLowerCase() : undefined,
      mobile,
      passwordHash,
      role,
      isActive,
      mustChangePassword: true,
      createdBy: req.user._id,
    });

    const employee = await Employee.create({
      userId: user._id,
      employeeCode: code,
      name,
      mobile,
      department: role,
      shiftId: shift._id,
      dailyRate,
      leaveBalance,
      isActive,
    });

    await logAudit({
      actor: req.user,
      action: 'CREATE_EMPLOYEE',
      entityType: 'Employee',
      entityId: employee._id,
      summary: `${req.user.name} created employee ${employee.employeeCode} (${employee.name}, ${role})`,
      metadata: { role, dailyRate, shift: shift.name },
      ipAddress: req.ip,
    });

    const populated = await Employee.findById(employee._id)
      .populate('shiftId')
      .populate('userId', 'role isActive mustChangePassword email');

    res.status(201).json({ success: true, data: populated });
  } catch (err) {
    next(err);
  }
}

async function updateEmployee(req, res, next) {
  try {
    const employee = await Employee.findById(req.params.id);
    if (!employee) {
      throw new ApiError(404, 'Employee not found');
    }

    const updates = req.body;
    if (updates.shiftId) {
      const shift = await Shift.findById(updates.shiftId);
      if (!shift) throw new ApiError(400, 'Selected shift does not exist');
      employee.shiftId = shift._id;
    }

    if (updates.name !== undefined) employee.name = updates.name;
    if (updates.mobile !== undefined) employee.mobile = updates.mobile;
    if (updates.role !== undefined) employee.department = updates.role;
    if (updates.dailyRate !== undefined) employee.dailyRate = updates.dailyRate;
    if (updates.leaveBalance !== undefined) employee.leaveBalance = updates.leaveBalance;
    if (updates.isActive !== undefined) employee.isActive = updates.isActive;

    await employee.save();

    const userUpdates = {};
    if (updates.name !== undefined) userUpdates.name = updates.name;
    if (updates.mobile !== undefined) userUpdates.mobile = updates.mobile;
    if (updates.role !== undefined) userUpdates.role = updates.role;
    if (updates.isActive !== undefined) {
      userUpdates.isActive = updates.isActive;
      if (!updates.isActive) userUpdates.refreshTokenHash = null;
    }

    if (Object.keys(userUpdates).length > 0) {
      await User.findByIdAndUpdate(employee.userId, userUpdates);
    }

    await logAudit({
      actor: req.user,
      action: 'UPDATE_EMPLOYEE',
      entityType: 'Employee',
      entityId: employee._id,
      summary: `${req.user.name} updated profile for ${employee.employeeCode} (${employee.name})`,
      metadata: updates,
      ipAddress: req.ip,
    });

    const populated = await Employee.findById(employee._id)
      .populate('shiftId')
      .populate('userId', 'role isActive mustChangePassword email');

    res.json({ success: true, data: populated });
  } catch (err) {
    next(err);
  }
}

async function updateSalaryRate(req, res, next) {
  try {
    const employee = await Employee.findById(req.params.id);
    if (!employee) {
      throw new ApiError(404, 'Employee not found');
    }

    if (req.user.role === 'manager' && employee.department === 'manager') {
      throw new ApiError(403, 'Only Super Admin can edit a Manager salary rate');
    }

    const oldRate = employee.dailyRate;
    employee.dailyRate = req.body.dailyRate;
    await employee.save();

    await logAudit({
      actor: req.user,
      action: 'UPDATE_SALARY_RATE',
      entityType: 'Employee',
      entityId: employee._id,
      summary: `${req.user.name} (${req.user.role}) updated daily salary rate for ${employee.employeeCode} (${employee.name}) from ₹${oldRate} to ₹${employee.dailyRate}`,
      metadata: { oldRate, newRate: employee.dailyRate, department: employee.department },
      ipAddress: req.ip,
    });

    const populated = await Employee.findById(employee._id)
      .populate('shiftId')
      .populate('userId', 'role isActive mustChangePassword email');

    res.json({ success: true, data: populated });
  } catch (err) {
    next(err);
  }
}

async function updateMyLanguage(req, res, next) {
  try {
    const employee = await Employee.findOneAndUpdate(
      { userId: req.user._id },
      { preferredLanguage: req.body.preferredLanguage },
      { new: true }
    );
    if (!employee) {
      throw new ApiError(404, 'Employee profile not found');
    }
    res.json({ success: true, data: employee });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createEmployeeSchema,
  updateEmployeeSchema,
  languageSchema,
  updateSalaryRateSchema,
  listEmployees,
  getEmployee,
  createEmployee,
  updateEmployee,
  updateSalaryRate,
  updateMyLanguage,
};
