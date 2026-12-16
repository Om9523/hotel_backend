const mongoose = require('mongoose');

/**
 * Domestic destinations master (e.g., Kashmir, Manali, Goa, Jaipur).
 */
const tourDestinationSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, unique: true, index: true },
    state: { type: String, required: true, trim: true },
    country: { type: String, default: 'India', trim: true },
    bestSeason: { type: String, default: '', trim: true },
    highlights: { type: String, default: '', trim: true },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TourDestination', tourDestinationSchema);
