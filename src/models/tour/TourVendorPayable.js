const mongoose = require('mongoose');

const payoutEntrySchema = new mongoose.Schema(
  {
    amount: { type: Number, required: true, min: 0 },
    method: {
      type: String,
      enum: ['cash', 'upi', 'bank_transfer', 'card', 'cheque', 'other'],
      default: 'bank_transfer',
    },
    referenceNumber: { type: String, default: '', trim: true },
    paidAt: { type: Date, default: Date.now },
    notes: { type: String, default: '', trim: true },
    paidBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { _id: true }
);

/**
 * Supplier payables owed by Sharma Tours & Travels for a booking/voucher.
 */
const tourVendorPayableSchema = new mongoose.Schema(
  {
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourBooking',
      required: true,
      index: true,
    },
    voucherId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourVoucher',
      default: null,
      index: true,
    },
    vendorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourVendor',
      required: true,
      index: true,
    },
    description: { type: String, required: true, trim: true },
    agreedAmount: { type: Number, required: true, min: 0 },
    paidAmount: { type: Number, default: 0, min: 0 },
    dueDate: { type: Date, default: null },
    status: {
      type: String,
      enum: ['pending', 'partial', 'paid', 'cancelled'],
      default: 'pending',
      index: true,
    },
    payouts: { type: [payoutEntrySchema], default: [] },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TourVendorPayable', tourVendorPayableSchema);
