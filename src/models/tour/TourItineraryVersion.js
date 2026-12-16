const mongoose = require('mongoose');

const itineraryItemSchema = new mongoose.Schema(
  {
    sortOrder: { type: Number, default: 0 },
    itemType: {
      type: String,
      enum: ['hotel', 'vehicle', 'activity', 'meal', 'other'],
      required: true,
    },
    masterRefId: { type: mongoose.Schema.Types.ObjectId, default: null },
    vendorId: { type: mongoose.Schema.Types.ObjectId, ref: 'TourVendor', default: null },
    title: { type: String, required: true, trim: true },
    description: { type: String, default: '', trim: true },
    roomCategory: { type: String, default: '', trim: true },
    mealPlan: { type: String, default: '', trim: true },
    pricingBasis: { type: String, enum: ['per_person', 'per_group'], default: 'per_group' },
    quantity: { type: Number, default: 1, min: 1 },
    // Internal supplier cost fields — ALWAYS stripped before returning to public quote view
    unitCost: { type: Number, default: 0, min: 0 },
    totalInternalCost: { type: Number, default: 0, min: 0 },
    notes: { type: String, default: '', trim: true },
  },
  { _id: true }
);

const itineraryDaySchema = new mongoose.Schema(
  {
    dayNumber: { type: Number, required: true, min: 1 },
    title: { type: String, required: true, trim: true },
    destinationId: { type: mongoose.Schema.Types.ObjectId, ref: 'TourDestination', default: null },
    summary: { type: String, default: '', trim: true },
    mealsIncluded: { type: String, default: 'Breakfast & Dinner', trim: true },
    items: { type: [itineraryItemSchema], default: [] },
  },
  { _id: true }
);

const paymentScheduleMilestoneSchema = new mongoose.Schema(
  {
    label: { type: String, required: true, trim: true }, // e.g., Booking Advance, Pre-Trip Balance
    percentage: { type: Number, default: 0, min: 0, max: 100 },
    amount: { type: Number, default: 0, min: 0 },
    dueDescription: { type: String, default: '', trim: true }, // e.g., At confirmation, 7 days before travel
  },
  { _id: true }
);

/**
 * Versioned quotation snapshot (V1, V2, ...).
 * Preserves historical quotes without mutating sent versions.
 */
const tourItineraryVersionSchema = new mongoose.Schema(
  {
    itineraryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourItinerary',
      required: true,
      index: true,
    },
    versionNumber: { type: Number, required: true, min: 1, default: 1 },
    shareToken: { type: String, required: true, unique: true, index: true },
    status: {
      type: String,
      enum: ['draft', 'sent', 'viewed', 'accepted', 'rejected'],
      default: 'draft',
      index: true,
    },
    validTill: { type: Date, default: null },
    travelStartDate: { type: Date, default: null },
    pricingMode: {
      type: String,
      enum: ['per_person', 'per_group'],
      default: 'per_person',
    },
    paxAdults: { type: Number, default: 2, min: 1 },
    paxChildren: { type: Number, default: 0, min: 0 },
    days: { type: [itineraryDaySchema], default: [] },

    // Costing & Margin (internal only)
    hotelCost: { type: Number, default: 0, min: 0 },
    transportCost: { type: Number, default: 0, min: 0 },
    activityCost: { type: Number, default: 0, min: 0 },
    miscCost: { type: Number, default: 0, min: 0 },
    totalInternalCost: { type: Number, default: 0, min: 0 },
    markupType: { type: String, enum: ['percent', 'flat'], default: 'percent' },
    markupValue: { type: Number, default: 15, min: 0 },
    markupAmount: { type: Number, default: 0, min: 0 },
    discountAmount: { type: Number, default: 0, min: 0 },

    // Customer-visible pricing
    taxableAmount: { type: Number, default: 0, min: 0 },
    gstPercent: { type: Number, default: 5, min: 0, max: 28 },
    gstAmount: { type: Number, default: 0, min: 0 },
    sellingPriceTotal: { type: Number, default: 0, min: 0 },
    sellingPricePerPerson: { type: Number, default: 0, min: 0 },

    inclusions: { type: [String], default: [] },
    exclusions: { type: [String], default: [] },
    terms: { type: String, default: '' },
    cancellationPolicy: { type: String, default: '' },
    paymentSchedule: { type: [paymentScheduleMilestoneSchema], default: [] },

    sentAt: { type: Date, default: null },
    viewedAt: { type: Date, default: null },
    respondedAt: { type: Date, default: null },
    customerComment: { type: String, default: '', trim: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

tourItineraryVersionSchema.index({ itineraryId: 1, versionNumber: 1 }, { unique: true });

module.exports = mongoose.model('TourItineraryVersion', tourItineraryVersionSchema);
