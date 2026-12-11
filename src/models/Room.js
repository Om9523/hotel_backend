const mongoose = require('mongoose');

const ROOM_STATUSES = [
  'available',
  'occupied',
  'cleaning',
  'ready',
  'out_of_order',
];

const roomSchema = new mongoose.Schema(
  {
    roomNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    floor: {
      type: Number,
      required: true,
      min: 0,
      index: true,
    },
    type: {
      type: String,
      enum: ['Standard', 'Deluxe', 'Executive', 'Suite'],
      required: true,
    },
    ratePerNight: {
      type: Number,
      required: true,
      min: 0,
    },
    status: {
      type: String,
      enum: ROOM_STATUSES,
      default: 'available',
      index: true,
    },
    currentStayId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Stay',
      default: null,
    },
    currentTaskId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'HousekeepingTask',
      default: null,
    },
    notes: {
      type: String,
      default: '',
      trim: true,
    },
  },
  { timestamps: true }
);

roomSchema.statics.STATUSES = ROOM_STATUSES;

module.exports = mongoose.model('Room', roomSchema);
