const mongoose = require('mongoose');

const leadNoteSchema = new mongoose.Schema(
  {
    text: { type: String, required: true, trim: true },
    addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    addedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const leadActivitySchema = new mongoose.Schema(
  {
    type: { type: String, required: true, trim: true },
    summary: { type: String, required: true, trim: true },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

/**
 * CRM Lead pipeline for Sharma Tours & Travels.
 */
const tourLeadSchema = new mongoose.Schema(
  {
    leadCode: { type: String, required: true, unique: true, index: true },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourCustomer',
      required: true,
      index: true,
    },
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true, index: true },
    email: { type: String, default: '', trim: true },
    source: {
      type: String,
      enum: ['whatsapp', 'website', 'call', 'walkin', 'referral', 'ads'],
      default: 'whatsapp',
      index: true,
    },
    stage: {
      type: String,
      enum: [
        'new',
        'contacted',
        'requirement_collected',
        'itinerary_sent',
        'negotiation',
        'booked',
        'lost',
      ],
      default: 'new',
      index: true,
    },
    selectedPackageId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourItinerary',
      default: null,
    },
    packageLabel: { type: String, default: '', trim: true },
    destinationInterest: { type: String, default: '', trim: true },
    nights: { type: Number, default: 0, min: 0 },
    days: { type: Number, default: 0, min: 0 },
    travelStartDate: { type: Date, default: null },
    paxAdults: { type: Number, default: 2, min: 1 },
    paxChildren: { type: Number, default: 0, min: 0 },
    budget: { type: Number, default: 0, min: 0 },
    rawInquiryText: { type: String, default: '', trim: true },
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    nextFollowUpAt: { type: Date, default: null, index: true },
    followUpNote: { type: String, default: '', trim: true },
    lostReason: { type: String, default: '', trim: true },
    notes: { type: [leadNoteSchema], default: [] },
    activities: { type: [leadActivitySchema], default: [] },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TourLead', tourLeadSchema);
