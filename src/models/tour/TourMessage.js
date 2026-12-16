const mongoose = require('mongoose');

/**
 * Individual messages inside a TourConversation (inbound customer or outbound agent/auto-reply).
 */
const tourMessageSchema = new mongoose.Schema(
  {
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourConversation',
      required: true,
      index: true,
    },
    waMessageId: {
      type: String,
      default: undefined,
      sparse: true,
      unique: true,
    },
    direction: { type: String, enum: ['inbound', 'outbound'], required: true },
    messageType: {
      type: String,
      enum: ['text', 'image', 'document', 'template', 'system'],
      default: 'text',
    },
    body: { type: String, default: '', trim: true },
    templateName: { type: String, default: '', trim: true },
    mediaUrl: { type: String, default: '' },
    status: {
      type: String,
      enum: ['received', 'queued', 'sent', 'delivered', 'read', 'failed'],
      default: 'sent',
    },
    retryCount: { type: Number, default: 0 },
    nextRetryAt: { type: Date, default: null },
    errorDetail: { type: String, default: '' },
    sentBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TourMessage', tourMessageSchema);
