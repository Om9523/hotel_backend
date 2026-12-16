const mongoose = require('mongoose');

/**
 * Sightseeing & activity master with per-person or per-group pricing basis.
 */
const tourActivitySchema = new mongoose.Schema(
  {
    destinationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourDestination',
      required: true,
      index: true,
    },
    vendorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourVendor',
      default: null,
    },
    title: { type: String, required: true, trim: true, index: true },
    category: {
      type: String,
      enum: ['sightseeing', 'adventure', 'transfer', 'ticket', 'guide', 'other'],
      default: 'sightseeing',
    },
    pricingBasis: {
      type: String,
      enum: ['per_person', 'per_group'],
      default: 'per_person',
    },
    costPrice: { type: Number, required: true, min: 0 },
    durationHours: { type: Number, default: 3, min: 0.5 },
    description: { type: String, default: '', trim: true },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TourActivity', tourActivitySchema);
