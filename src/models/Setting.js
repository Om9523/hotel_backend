const mongoose = require('mongoose');

const settingSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: 'hotel_config',
      unique: true,
    },
    hotelName: {
      type: String,
      default: 'Hotel Raj Residency',
      trim: true,
    },
    defaultCheckOutTime: {
      type: String,
      default: '11:00',
      match: /^\d{2}:\d{2}$/,
    },
    lateGraceMinutes: {
      type: Number,
      default: 15,
      min: 0,
      max: 120,
    },
    lateFreeCount: {
      type: Number,
      default: 2, // e.g., 2 late marks free per month before deduction
      min: 0,
    },
    lateDeductionAmount: {
      type: Number,
      default: 150, // ₹150 per chargeable late day
      min: 0,
    },
    overtimeRatePerHour: {
      type: Number,
      default: 100, // ₹100 per overtime hour
      min: 0,
    },
    standardShiftHours: {
      type: Number,
      default: 8,
      min: 1,
      max: 16,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

settingSchema.statics.getConfig = async function getConfig() {
  let doc = await this.findOne({ key: 'hotel_config' });
  if (!doc) {
    doc = await this.create({ key: 'hotel_config' });
  }
  return doc;
};

module.exports = mongoose.model('Setting', settingSchema);
