const mongoose = require('mongoose');

/**
 * Customer payments and refunds for Tour & Travels (isolated from Hotel Payment).
 * Designed with optional gateway fields so Razorpay can plug in later without migration.
 */
const tourPaymentSchema = new mongoose.Schema(
  {
    receiptNumber: { type: String, required: true, unique: true, index: true },
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourBooking',
      required: true,
      index: true,
    },
    invoiceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourInvoice',
      default: null,
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourCustomer',
      required: true,
    },
    direction: {
      type: String,
      enum: ['received', 'refund'],
      default: 'received',
      index: true,
    },
    milestoneLabel: { type: String, default: 'Advance', trim: true },
    amount: { type: Number, required: true, min: 0 },
    method: {
      type: String,
      enum: ['cash', 'upi', 'card', 'bank_transfer', 'cheque', 'razorpay', 'other'],
      default: 'upi',
      index: true,
    },
    referenceNumber: { type: String, default: '', trim: true },
    gatewayOrderId: { type: String, default: '', trim: true },
    gatewayPaymentId: { type: String, default: '', trim: true },
    paidAt: { type: Date, default: Date.now, index: true },
    notes: { type: String, default: '', trim: true },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TourPayment', tourPaymentSchema);
