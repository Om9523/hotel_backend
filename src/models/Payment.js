const mongoose = require('mongoose');

const paymentSchema = new mongoose.Schema(
  {
    receiptNumber: { type: String, required: true, unique: true, index: true },
    bookingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', default: null, index: true },
    stayId: { type: mongoose.Schema.Types.ObjectId, ref: 'Stay', default: null, index: true },
    vendorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Vendor', default: null, index: true },
    payerName: { type: String, required: true, trim: true },
    payerPhone: { type: String, default: '', trim: true },
    type: {
      type: String,
      enum: ['advance', 'room_charge', 'additional_charge', 'final_settlement', 'refund', 'other'],
      default: 'room_charge',
      index: true,
    },
    direction: { type: String, enum: ['received', 'refund'], default: 'received', index: true },
    amount: { type: Number, required: true, min: 0 },
    paymentMethod: {
      type: String,
      enum: ['cash', 'upi', 'card', 'bank_transfer', 'online', 'other'],
      default: 'cash',
      index: true,
    },
    referenceNumber: { type: String, default: '', trim: true },
    paidAt: { type: Date, default: Date.now, index: true },
    notes: { type: String, default: '', trim: true },
    receivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Payment', paymentSchema);
