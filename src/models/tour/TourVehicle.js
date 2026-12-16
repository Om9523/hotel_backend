const mongoose = require('mongoose');

/**
 * Transport vehicles master (Sedan, Innova Crysta, Tempo Traveller, Volvo).
 */
const tourVehicleSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, index: true },
    vehicleType: {
      type: String,
      enum: ['sedan', 'suv', 'tempo_traveller', 'bus', 'volvo', 'other'],
      default: 'suv',
    },
    capacity: { type: Number, required: true, min: 1, default: 4 },
    vendorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourVendor',
      default: null,
      index: true,
    },
    rateType: {
      type: String,
      enum: ['per_day', 'per_km', 'fixed_route'],
      default: 'per_day',
    },
    baseRate: { type: Number, required: true, min: 0 },
    driverAllowancePerDay: { type: Number, default: 0, min: 0 },
    notes: { type: String, default: '', trim: true },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TourVehicle', tourVehicleSchema);
