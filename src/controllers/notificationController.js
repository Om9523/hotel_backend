const Notification = require('../models/Notification');

async function listMyNotifications(req, res, next) {
  try {
    const userId = req.user._id;
    const role = req.user.role;

    const notifications = await Notification.find({
      $or: [{ recipientId: userId }, { targetRole: role }],
    })
      .sort({ createdAt: -1 })
      .limit(50);

    const formatted = notifications.map((n) => {
      const obj = n.toObject();
      obj.isRead = n.readBy.some((id) => id.toString() === userId.toString());
      return obj;
    });

    const unreadCount = formatted.filter((n) => !n.isRead).length;
    res.json({ success: true, data: { notifications: formatted, unreadCount } });
  } catch (err) {
    next(err);
  }
}

async function markAsRead(req, res, next) {
  try {
    const userId = req.user._id;
    await Notification.findByIdAndUpdate(req.params.id, {
      $addToSet: { readBy: userId },
    });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

async function markAllAsRead(req, res, next) {
  try {
    const userId = req.user._id;
    const role = req.user.role;
    await Notification.updateMany(
      { $or: [{ recipientId: userId }, { targetRole: role }] },
      { $addToSet: { readBy: userId } }
    );
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

module.exports = { listMyNotifications, markAsRead, markAllAsRead };
