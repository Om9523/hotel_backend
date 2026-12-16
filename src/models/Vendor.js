const mongoose = require('mongoose');

const vendorSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, index: true },
    code: { type: String, required: true, trim: true, uppercase: true, unique: true },
    type: {
      type: String,
      enum: ['travel_agency', 'ota', 'corporate', 'event', 'other'],
      default: 'travel_agency',
      index: true,
    },
    contactPerson: { type: String, default: '', trim: true },
    phone: { type: String, default: '', trim: true },
    email: { type: String, default: '', trim: true, lowercase: true },
    gstNumber: { type: String, default: '', trim: true, uppercase: true },
    address: { type: String, default: '', trim: true },
    commissionPercent: { type: Number, default: 0, min: 0, max: 100 },
    notes: { type: String, default: '', trim: true },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Vendor', vendorSchema);
