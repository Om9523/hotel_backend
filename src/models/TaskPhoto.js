const mongoose = require('mongoose');

const PHOTO_TYPES = [
  'washroom',
  'bed',
  'top_to_bottom',
  'dustbin',
  'curtain',
];

const taskPhotoSchema = new mongoose.Schema(
  {
    taskId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'HousekeepingTask',
      required: true,
      index: true,
    },
    roomId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Room',
      required: true,
      index: true,
    },
    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    photoType: {
      type: String,
      enum: PHOTO_TYPES,
      required: true,
    },
    submissionCycle: {
      type: Number,
      default: 1,
      min: 1,
    },
    url: {
      type: String,
      required: true,
    },
    publicId: {
      type: String,
      required: true,
    },
    bytes: {
      type: Number,
      default: 0,
    },
    width: {
      type: Number,
      default: 0,
    },
    height: {
      type: Number,
      default: 0,
    },
    capturedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

// Each cycle has at most one photo per type; older cycles remain immutable for permanent history
taskPhotoSchema.index(
  { taskId: 1, submissionCycle: 1, photoType: 1 },
  { unique: true }
);

taskPhotoSchema.statics.PHOTO_TYPES = PHOTO_TYPES;

module.exports = mongoose.model('TaskPhoto', taskPhotoSchema);
