const mongoose = require('mongoose');

/**
 * Supplier booking & confirmation voucher (Hotel, Cab/Driver, Guide, Activity).
 */
const tourVoucherSchema = new mongoose.Schema(
  {
    voucherNumber: { type: String, required: true, unique: true, index: true },
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourBooking',
      required: true,
      index: true,
    },
    vendorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourVendor',
      default: null,
      index: true,
    },
    serviceType: {
      type: String,
      enum: ['hotel', 'cab', 'guide', 'activity', 'other'],
      required: true,
    },
    serviceTitle: { type: String, required: true, trim: true },
    serviceDateFrom: { type: Date, default: null },
    serviceDateTo: { type: Date, default: null },
    // Hotel specifics
    hotelName: { type: String, default: '', trim: true },
    roomCategory: { type: String, default: '', trim: true },
    mealPlan: { type: String, default: '', trim: true },
    roomsCount: { type: Number, default: 1, min: 0 },
    // Cab / Guide specifics
    driverName: { type: String, default: '', trim: true },
    driverPhone: { type: String, default: '', trim: true },
    vehicleNumber: { type: String, default: '', trim: true },
    pickupPoint: { type: String, default: '', trim: true },
    // Confirmation tracking
    vendorStatus: {
      type: String,
      enum: ['requested', 'confirmed', 'reconfirmed', 'cancelled'],
      default: 'requested',
      index: true,
    },
    confirmationRef: { type: String, default: '', trim: true },
    agreedVendorCost: { type: Number, default: 0, min: 0 },
    specialInstructions: { type: String, default: '', trim: true },
    issuedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TourVoucher', tourVoucherSchema);
