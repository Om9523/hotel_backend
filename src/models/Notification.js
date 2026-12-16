const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema(
  {
    recipientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    targetRole: {
      type: String,
      enum: [
        'super_admin',
        'manager',
        'reception',
        'housekeeping',
        'kitchen',
        'sales_agent',
        'operations',
        'accounts',
        null,
      ],
      default: null,
      index: true,
    },
    type: {
      type: String,
      enum: [
        'cleaning_task_created',
        'photos_submitted',
        'task_approved',
        'task_rejected',
        'leave_requested',
        'leave_approved',
        'leave_rejected',
        'auto_checkout',
        'new_booking',
        'vendor_new_booking',
        'tour_lead_assigned',
        'tour_quote_viewed',
        'tour_quote_accepted',
        'tour_trip_reminder',
      ],
      required: true,
    },
    title: {
      type: String,
      required: true,
    },
    message: {
      type: String,
      required: true,
    },
    entityType: {
      type: String,
      default: '',
    },
    entityId: {
      type: String,
      default: '',
    },
    readBy: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
  },
  { timestamps: true }
);

module.exports = mongoose.model('Notification', notificationSchema);
