const AuditLog = require('../models/AuditLog');

/**
 * Record an immutable audit trail entry for critical system mutations.
 */
async function logAudit({
  actor,
  action,
  entityType,
  entityId = null,
  summary,
  metadata = {},
  ipAddress = '',
}) {
  try {
    await AuditLog.create({
      actorId: actor?._id || actor?.id || null,
      actorName: actor?.name || 'System',
      actorRole: actor?.role || 'system',
      action,
      entityType,
      entityId: entityId ? String(entityId) : null,
      summary,
      metadata,
      ipAddress,
    });
  } catch (err) {
    console.error('[AuditLog] Failed to record audit entry:', err.message);
  }
}

module.exports = { logAudit };
