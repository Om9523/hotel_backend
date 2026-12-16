const mongoose = require('mongoose');

/**
 * Itinerary header representing either a Ready Package Template (isTemplate=true)
 * or a Customer Quote Itinerary linked to a TourLead (isTemplate=false).
 */
const tourItinerarySchema = new mongoose.Schema(
  {
    code: { type: String, required: true, trim: true, uppercase: true, unique: true, index: true },
    isTemplate: { type: Boolean, default: false, index: true },
    title: { type: String, required: true, trim: true, index: true },
    destinationIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'TourDestination' }],
    nights: { type: Number, required: true, min: 1, default: 3 },
    daysCount: { type: Number, required: true, min: 1, default: 4 },
    packageCategory: {
      type: String,
      enum: ['Standard', 'Deluxe', 'Luxury', 'Honeymoon', 'Family', 'Adventure', 'Pilgrimage'],
      default: 'Deluxe',
    },
    startingPricePerPerson: { type: Number, default: 0, min: 0 },
    highlights: { type: String, default: '', trim: true },
    leadId: { type: mongoose.Schema.Types.ObjectId, ref: 'TourLead', default: null, index: true },
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'TourCustomer', default: null },
    activeVersionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourItineraryVersion',
      default: null,
    },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TourItinerary', tourItinerarySchema);
