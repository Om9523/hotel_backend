const User = require('../models/User');
const Attendance = require('../models/Attendance');
const ApiError = require('../utils/ApiError');
const { verifyAccessToken } = require('../utils/jwt');
const { ensureEmployeeForUser } = require('../services/employeeSyncService');
const { resolveShiftWindow } = require('../services/attendanceService');

const PUNCH_IN_EXEMPT_ROLES = ['super_admin', 'sales_agent', 'operations', 'accounts'];

/**
 * Determine whether a user has punched in (or is marked present) for their current shift.
 * Super Admin and Tour & Travels staff do not use hotel attendance punch-in.
 */
async function getUserPunchInStatus(user) {
  if (!user) {
    return { hasPunchedInToday: false, todayAttendance: null, employee: null };
  }
  if (PUNCH_IN_EXEMPT_ROLES.includes(user.role)) {
    return { hasPunchedInToday: true, todayAttendance: null, employee: null };
  }

  const employee = await ensureEmployeeForUser(user);
  if (!employee) {
    return { hasPunchedInToday: false, todayAttendance: null, employee: null };
  }

  const { anchorDate } = resolveShiftWindow(employee.shiftId, new Date());
  const todayAttendance = await Attendance.findOne({
    employeeId: employee._id,
    date: anchorDate,
  });

  const hasPunchedInToday = Boolean(
    todayAttendance &&
      (todayAttendance.punchInAt || ['on_time', 'late'].includes(todayAttendance.status))
  );

  return { hasPunchedInToday, todayAttendance, employee };
}

/**
 * Authenticate requests via HTTP-only cookie or Authorization Bearer header.
 */
async function requireAuth(req, res, next) {
  try {
    let token = req.cookies?.accessToken;
    if (!token && req.headers.authorization?.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
      throw new ApiError(401, 'Authentication required');
    }

    let decoded;
    try {
      decoded = verifyAccessToken(token);
    } catch {
      throw new ApiError(401, 'Invalid or expired access token');
    }

    const user = await User.findById(decoded.sub);
    if (!user || !user.isActive) {
      throw new ApiError(401, 'Account is inactive or no longer exists');
    }

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Enforce forced password change on first login before accessing operational APIs.
 */
function requirePasswordChanged(req, res, next) {
  if (req.user?.mustChangePassword) {
    return next(
      new ApiError(403, 'Password change required on first login', {
        code: 'MUST_CHANGE_PASSWORD',
      })
    );
  }
  return next();
}

/**
 * Enforce daily punch-in before accessing dashboard or operational modules.
 * Super Admin is exempt.
 */
async function requirePunchIn(req, res, next) {
  try {
    if (PUNCH_IN_EXEMPT_ROLES.includes(req.user?.role)) {
      return next();
    }
    const { hasPunchedInToday } = await getUserPunchInStatus(req.user);
    if (!hasPunchedInToday) {
      return next(
        new ApiError(
          403,
          'Please punch in with selfie and GPS location first to access your workspace.',
          { code: 'PUNCH_IN_REQUIRED' }
        )
      );
    }
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  requireAuth,
  requirePasswordChanged,
  requirePunchIn,
  getUserPunchInStatus,
};
