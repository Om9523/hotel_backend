const mongoose = require('mongoose');

/**
 * Travel suppliers paid by Sharma Tours & Travels (partner hotels, cab operators, guides, DMCs).
 * Distinct from Hotel's Vendor model (which tracks B2B room referral partners).
 */
const tourVendorSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, trim: true, uppercase: true, unique: true },
    name: { type: String, required: true, trim: true, index: true },
    category: {
      type: String,
      enum: ['hotel', 'transport', 'guide', 'dmc', 'activity_operator', 'other'],
      required: true,
      index: true,
    },
    contactPerson: { type: String, default: '', trim: true },
    phone: { type: String, default: '', trim: true },
    email: { type: String, default: '', trim: true, lowercase: true },
    city: { type: String, default: '', trim: true },
    gstNumber: { type: String, default: '', trim: true, uppercase: true },
    bankDetails: { type: String, default: '', trim: true },
    notes: { type: String, default: '', trim: true },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TourVendor', tourVendorSchema);
