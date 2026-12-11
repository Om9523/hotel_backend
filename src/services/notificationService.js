const Notification = require('../models/Notification');
const { getIO } = require('./socketService');

/**
 * Persist notification in MongoDB and broadcast in real time via Socket.IO.
 */
async function createNotification({
  recipientId = null,
  targetRole = null,
  type,
  title,
  message,
  entityType = '',
  entityId = '',
}) {
  const notification = await Notification.create({
    recipientId,
    targetRole,
    type,
    title,
    message,
    entityType,
    entityId: entityId ? String(entityId) : '',
  });

  const io = getIO();
  if (io) {
    const payload = {
      _id: notification._id,
      type: notification.type,
      title: notification.title,
      message: notification.message,
      entityType: notification.entityType,
      entityId: notification.entityId,
      createdAt: notification.createdAt,
      isRead: false,
    };

    if (recipientId) {
      io.to(`user:${recipientId.toString()}`).emit('notification:new', payload);
    }
    if (targetRole) {
      io.to(`role:${targetRole}`).emit('notification:new', payload);
    }
  }

  return notification;
}

module.exports = { createNotification };
