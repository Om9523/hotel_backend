const ApiError = require('../utils/ApiError');

/**
 * Validate request body, query, or params against a Zod schema.
 */
function validate(schema, source = 'body') {
  return (req, res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      const issues = result.error.issues.map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      }));
      return next(
        new ApiError(400, issues[0]?.message || 'Validation failed', { issues })
      );
    }
    req[source] = result.data;
    return next();
  };
}

module.exports = { validate };
