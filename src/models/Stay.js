const mongoose = require('mongoose');

const stayGuestSchema = new mongoose.Schema({
  guestId: { type: mongoose.Schema.Types.ObjectId, ref: 'Guest', default: null },
  name: { type: String, required: true, trim: true },
  phone: { type: String, default: '', trim: true },
  address: { type: String, default: '', trim: true },
  idType: { type: String, enum: ['aadhar', 'pan', 'passport', 'driving_license', 'voter_id', 'other', ''], default: '' },
  idNumber: { type: String, default: '', trim: true },
  idDocumentUrl: { type: String, default: '' },
}, { _id: true });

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
    // Booking reservation link. Walk-in stays leave this null.
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Booking',
      default: null,
      index: true,
    },
    guestId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Guest',
      default: null,
      index: true,
    },
    guests: { type: [stayGuestSchema], default: [] },
    invoiceId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    guestAddress: { type: String, default: '', trim: true },
    idType: { type: String, enum: ['aadhar', 'pan', 'passport', 'driving_license', 'voter_id', 'other', ''], default: '' },
    idNumber: { type: String, default: '', trim: true },
    idDocumentUrl: { type: String, default: '' },
    roomRate: { type: Number, default: 0, min: 0 },
    discountAmount: { type: Number, default: 0, min: 0 },
    amountToPay: { type: Number, default: 0, min: 0 },
    additionalCharges: [{
      description: { type: String, required: true, trim: true },
      amount: { type: Number, required: true, min: 0 },
      addedAt: { type: Date, default: Date.now },
      addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    }],
  },
  { timestamps: true }
);

module.exports = mongoose.model('Stay', staySchema);
