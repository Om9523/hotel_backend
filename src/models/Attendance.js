const mongoose = require('mongoose');

const attendanceSchema = new mongoose.Schema(
  {
    employeeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Employee',
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    shiftId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Shift',
      required: true,
    },
    date: {
      type: String, // "YYYY-MM-DD" shift anchor date
      required: true,
      index: true,
    },
    punchInAt: {
      type: Date,
      default: null,
    },
    punchOutAt: {
      type: Date,
      default: null,
    },
    punchInLocation: {
      lat: { type: Number, default: null },
      lng: { type: Number, default: null },
      label: { type: String, default: '' },
    },
    punchOutLocation: {
      lat: { type: Number, default: null },
      lng: { type: Number, default: null },
      label: { type: String, default: '' },
    },
    punchInPhotoUrl: {
      type: String,
      default: '',
    },
    punchInPhotoPublicId: {
      type: String,
      default: '',
    },
    punchOutPhotoUrl: {
      type: String,
      default: '',
    },
    punchOutPhotoPublicId: {
      type: String,
      default: '',
    },
    status: {
      type: String,
      enum: ['on_time', 'late', 'absent', 'on_leave'],
      required: true,
      index: true,
    },
    lateMinutes: {
      type: Number,
      default: 0,
      min: 0,
    },
    workingMinutes: {
      type: Number,
      default: 0,
      min: 0,
    },
    overtimeMinutes: {
      type: Number,
      default: 0,
      min: 0,
    },
    isPaidLeave: {
      type: Boolean,
      default: false,
    },
    isManualCorrection: {
      type: Boolean,
      default: false,
    },
    correctionReason: {
      type: String,
      default: '',
      trim: true,
    },
    correctedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

// Prevent duplicate punch-in on the same shift day
attendanceSchema.index({ employeeId: 1, date: 1 }, { unique: true });

module.exports = mongoose.model('Attendance', attendanceSchema);
