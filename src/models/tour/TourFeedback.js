const mongoose = require('mongoose');

/**
 * Post-trip customer feedback & repeat-marketing outreach tracker.
 */
const tourFeedbackSchema = new mongoose.Schema(
  {
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourBooking',
      required: true,
      unique: true,
      index: true,
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourCustomer',
      required: true,
      index: true,
    },
    token: { type: String, required: true, unique: true, index: true },
    rating: { type: Number, min: 1, max: 5, default: null },
    hotelRating: { type: Number, min: 1, max: 5, default: null },
    transportRating: { type: Number, min: 1, max: 5, default: null },
    comments: { type: String, default: '', trim: true },
    wouldRecommend: { type: Boolean, default: null },
    submittedAt: { type: Date, default: null },
    repeatInterestTags: { type: [String], default: [] },
    outreachCount: { type: Number, default: 0 },
    lastOutreachAt: { type: Date, default: null },
    lastOutreachNote: { type: String, default: '', trim: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TourFeedback', tourFeedbackSchema);
