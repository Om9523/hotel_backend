const mongoose = require('mongoose');

const shiftSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      unique: true,
    },
    code: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      unique: true,
    },
    startTime: {
      type: String, // "HH:mm" e.g. "07:00"
      required: true,
      match: /^\d{2}:\d{2}$/,
    },
    endTime: {
      type: String, // "HH:mm" e.g. "15:00" or "07:00"
      required: true,
      match: /^\d{2}:\d{2}$/,
    },
    crossesMidnight: {
      type: Boolean,
      default: false,
    },
    graceMinutes: {
      type: Number,
      default: 15,
      min: 0,
      max: 180,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Shift', shiftSchema);
