const mongoose = require('mongoose');

/**
 * Shared WhatsApp / Messaging inbox conversation per lead phone.
 * Tracks 24-hour Meta WhatsApp customer service window cleanly.
 */
const tourConversationSchema = new mongoose.Schema(
  {
    leadId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourLead',
      required: true,
      unique: true,
      index: true,
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourCustomer',
      required: true,
    },
    waPhone: { type: String, required: true, trim: true, unique: true, index: true },
    assignedAgentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    status: { type: String, enum: ['open', 'closed'], default: 'open', index: true },
    lastInboundAt: { type: Date, default: null },
    windowExpiresAt: { type: Date, default: null },
    lastMessageAt: { type: Date, default: Date.now, index: true },
    lastMessagePreview: { type: String, default: '', trim: true },
    unreadCount: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TourConversation', tourConversationSchema);
