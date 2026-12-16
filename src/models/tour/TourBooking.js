const mongoose = require('mongoose');

const passengerSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    age: { type: Number, default: null },
    gender: { type: String, enum: ['M', 'F', 'Other', ''], default: '' },
    phone: { type: String, default: '', trim: true },
    idType: {
      type: String,
      enum: ['aadhar', 'pan', 'passport', 'driving_license', 'voter_id', 'other', ''],
      default: '',
    },
    idNumber: { type: String, default: '', trim: true },
    documentUrl: { type: String, default: '' },
  },
  { _id: true }
);

const bookingDocumentSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    category: {
      type: String,
      enum: ['ticket', 'id_proof', 'hotel_confirmation', 'voucher', 'other'],
      default: 'other',
    },
    url: { type: String, required: true },
    publicId: { type: String, default: '' },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

/**
 * Confirmed Tour Booking created from an accepted TourItineraryVersion (or direct booking).
 */
const tourBookingSchema = new mongoose.Schema(
  {
    bookingNumber: { type: String, required: true, unique: true, index: true },
    leadId: { type: mongoose.Schema.Types.ObjectId, ref: 'TourLead', default: null, index: true },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourCustomer',
      required: true,
      index: true,
    },
    itineraryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourItinerary',
      default: null,
    },
    acceptedVersionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourItineraryVersion',
      default: null,
    },
    title: { type: String, required: true, trim: true },
    destinationSummary: { type: String, default: '', trim: true },
    travelStartDate: { type: Date, required: true, index: true },
    travelEndDate: { type: Date, required: true, index: true },
    paxAdults: { type: Number, default: 2, min: 1 },
    paxChildren: { type: Number, default: 0, min: 0 },
    passengers: { type: [passengerSchema], default: [] },
    documents: { type: [bookingDocumentSchema], default: [] },
    assignedAgentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    opsOwnerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    status: {
      type: String,
      enum: ['confirmed', 'in_progress', 'completed', 'cancelled'],
      default: 'confirmed',
      index: true,
    },
    // Financials snapshotted at confirmation
    taxableAmount: { type: Number, default: 0, min: 0 },
    gstPercent: { type: Number, default: 5, min: 0 },
    gstAmount: { type: Number, default: 0, min: 0 },
    grandTotal: { type: Number, required: true, min: 0 },
    estimatedInternalCost: { type: Number, default: 0, min: 0 },
    cancellationReason: { type: String, default: '', trim: true },
    cancelledAt: { type: Date, default: null },
    notes: { type: String, default: '', trim: true },
    preTripReminderSentAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TourBooking', tourBookingSchema);
