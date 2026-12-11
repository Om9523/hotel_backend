const ApiError = require('../utils/ApiError');

/**
 * Restrict endpoint access to specific roles.
 * Super Admin is strictly read-only everywhere except manager account creation,
 * which is enforced by never granting super_admin to mutation routes.
 */
function requireRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return next(new ApiError(401, 'Authentication required'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new ApiError(403, 'You do not have permission to perform this action')
      );
    }
    return next();
  };
}

module.exports = { requireRoles };
