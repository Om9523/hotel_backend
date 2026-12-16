const Employee = require('../models/Employee');
const Shift = require('../models/Shift');
const User = require('../models/User');

const DEFAULT_RATE_BY_ROLE = {
  manager: 1800,
  reception: 950,
  housekeeping: 650,
  kitchen: 850,
};

/**
 * Guarantee an Employee profile exists for any active non-super-admin staff/manager user.
 * Ensures existing managers/staff can immediately punch in/out and appear in payroll.
 */
async function ensureEmployeeForUser(user, { dailyRate = null, shiftId = null } = {}) {
  if (!user || ['super_admin', 'sales_agent', 'operations', 'accounts'].includes(user.role)) return null;

  let emp = await Employee.findOne({ userId: user._id }).populate('shiftId');
  if (emp) return emp;

  let targetShiftId = shiftId;
  if (!targetShiftId) {
    const defaultShift =
      (await Shift.findOne({ code: 'MORN', isActive: true })) ||
      (await Shift.findOne({ isActive: true })) ||
      (await Shift.findOne());
    if (!defaultShift) return null;
    targetShiftId = defaultShift._id;
  }

  emp = await Employee.create({
    userId: user._id,
    employeeCode: user.employeeCode,
    name: user.name,
    mobile: user.mobile,
    department: user.role,
    shiftId: targetShiftId,
    dailyRate: dailyRate ?? DEFAULT_RATE_BY_ROLE[user.role] ?? 800,
    leaveBalance: 12,
    isActive: user.isActive,
  });

  return Employee.findById(emp._id).populate('shiftId');
}

/**
 * Sync missing Employee records for all active manager/staff users.
 */
async function ensureEmployeesForAllStaff() {
  const users = await User.find({
    role: { $in: ['manager', 'reception', 'housekeeping', 'kitchen'] },
    isActive: true,
  });
  for (const user of users) {
    await ensureEmployeeForUser(user);
  }
}

module.exports = { ensureEmployeeForUser, ensureEmployeesForAllStaff };
