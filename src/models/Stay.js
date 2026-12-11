const mongoose = require('mongoose');

const staySchema = new mongoose.Schema(
  {
    roomId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Room',
      required: true,
      index: true,
    },
    guestName: {
      type: String,
      required: true,
      trim: true,
    },
    guestPhone: {
      type: String,
      default: '',
      trim: true,
    },
    guestCount: {
      type: Number,
      default: 1,
      min: 1,
    },
    checkInAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
    expectedCheckOutAt: {
      type: Date,
      required: true,
      index: true,
    },
    actualCheckOutAt: {
      type: Date,
      default: null,
    },
    checkOutType: {
      type: String,
      enum: ['manual', 'auto', null],
      default: null,
    },
    status: {
      type: String,
      enum: ['active', 'checked_out'],
      default: 'active',
      index: true,
    },
    checkedInBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    checkedOutBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    // Future Phase 2 extension hooks (no schema redesign needed later)
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    guestId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    invoiceId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Stay', staySchema);
