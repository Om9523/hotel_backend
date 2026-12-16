const bcrypt = require('bcryptjs');
const { z } = require('zod');
const User = require('../models/User');
const Employee = require('../models/Employee');
const ApiError = require('../utils/ApiError');
const {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  getCookieOptions,
} = require('../utils/jwt');
const { logAudit } = require('../services/auditService');
const { getUserPunchInStatus } = require('../middleware/auth');

const loginSchema = z.object({
  identifier: z.string().trim().min(2, 'Employee ID, mobile, or email is required'),
  password: z.string().min(1, 'Password is required'),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z
    .string()
    .min(6, 'New password must be at least 6 characters')
    .max(100),
});

async function issueTokensAndRespond(res, user, employee, hasPunchedInToday = false) {
  const payload = { sub: user._id.toString(), role: user.role };
  const accessToken = signAccessToken(payload);
  const refreshToken = signRefreshToken(payload);

  user.refreshTokenHash = await bcrypt.hash(refreshToken, 10);
  user.lastLoginAt = new Date();
  await user.save();

  res.cookie('accessToken', accessToken, getCookieOptions(15 * 60 * 1000));
  res.cookie('refreshToken', refreshToken, getCookieOptions(7 * 24 * 60 * 60 * 1000));

  return res.json({
    success: true,
    data: {
      accessToken,
      refreshToken,
      hasPunchedInToday,
      user: {
        id: user._id,
        employeeCode: user.employeeCode,
        name: user.name,
        email: user.email,
        mobile: user.mobile,
        role: user.role,
        isActive: user.isActive,
        mustChangePassword: user.mustChangePassword,
      },
      employee: employee || null,
    },
  });
}

async function login(req, res, next) {
  try {
    const { identifier, password } = req.body;
    const normalized = identifier.trim();

    const user = await User.findOne({
      $or: [
        { employeeCode: normalized.toUpperCase() },
        { mobile: normalized },
        { email: normalized.toLowerCase() },
      ],
    }).select('+passwordHash +refreshTokenHash');

    if (!user) {
      throw new ApiError(401, 'Invalid credentials');
    }
    if (!user.isActive) {
      throw new ApiError(403, 'Your account is deactivated. Contact the Manager.');
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      throw new ApiError(401, 'Invalid credentials');
    }

    const { hasPunchedInToday, employee } = await getUserPunchInStatus(user);
    await logAudit({
      actor: user,
      action: 'USER_LOGIN',
      entityType: 'User',
      entityId: user._id,
      summary: `${user.name} (${user.role}) logged in`,
      ipAddress: req.ip,
    });

    return issueTokensAndRespond(res, user, employee, hasPunchedInToday);
  } catch (err) {
    next(err);
  }
}

async function refresh(req, res, next) {
  try {
    const token = req.cookies?.refreshToken || req.body?.refreshToken;
    if (!token) {
      throw new ApiError(401, 'Refresh token missing');
    }

    let decoded;
    try {
      decoded = verifyRefreshToken(token);
    } catch {
      throw new ApiError(401, 'Invalid or expired refresh token');
    }

    const user = await User.findById(decoded.sub).select('+refreshTokenHash');
    if (!user || !user.isActive || !user.refreshTokenHash) {
      throw new ApiError(401, 'Session invalid');
    }

    const valid = await bcrypt.compare(token, user.refreshTokenHash);
    if (!valid) {
      throw new ApiError(401, 'Refresh token mismatch');
    }

    const { hasPunchedInToday, employee } = await getUserPunchInStatus(user);
    return issueTokensAndRespond(res, user, employee, hasPunchedInToday);
  } catch (err) {
    next(err);
  }
}

async function logout(req, res, next) {
  try {
    if (req.user) {
      await User.findByIdAndUpdate(req.user._id, { refreshTokenHash: null });
    }
    const clearOpts = {
      httpOnly: true,
      secure: getCookieOptions(0).secure,
      sameSite: getCookieOptions(0).sameSite,
      path: '/',
    };
    res.clearCookie('accessToken', clearOpts);
    res.clearCookie('refreshToken', clearOpts);
    res.json({ success: true, message: 'Logged out successfully' });
  } catch (err) {
    next(err);
  }
}

async function me(req, res, next) {
  try {
    const { hasPunchedInToday, employee } = await getUserPunchInStatus(req.user);
    res.json({
      success: true,
      data: {
        hasPunchedInToday,
        user: {
          id: req.user._id,
          employeeCode: req.user.employeeCode,
          name: req.user.name,
          email: req.user.email,
          mobile: req.user.mobile,
          role: req.user.role,
          isActive: req.user.isActive,
          mustChangePassword: req.user.mustChangePassword,
          lastLoginAt: req.user.lastLoginAt,
        },
        employee: employee || null,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function changePassword(req, res, next) {
  try {
    const { currentPassword, newPassword } = req.body;
    const user = await User.findById(req.user._id).select('+passwordHash');
    if (!user) {
      throw new ApiError(404, 'User not found');
    }

    const match = await user.comparePassword(currentPassword);
    if (!match) {
      throw new ApiError(400, 'Current password is incorrect');
    }
    if (currentPassword === newPassword) {
      throw new ApiError(400, 'New password must differ from current password');
    }

    user.passwordHash = await User.hashPassword(newPassword);
    user.mustChangePassword = false;
    await user.save();

    await logAudit({
      actor: user,
      action: 'PASSWORD_CHANGED',
      entityType: 'User',
      entityId: user._id,
      summary: `${user.name} updated their password`,
      ipAddress: req.ip,
    });

    res.json({
      success: true,
      message: 'Password updated successfully',
      data: { mustChangePassword: false },
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  loginSchema,
  changePasswordSchema,
  login,
  refresh,
  logout,
  me,
  changePassword,
};
