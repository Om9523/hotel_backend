const User = require('../models/User');
const ApiError = require('../utils/ApiError');
const { verifyAccessToken } = require('../utils/jwt');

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

module.exports = { requireAuth, requirePasswordChanged };
