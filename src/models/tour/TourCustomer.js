const mongoose = require('mongoose');

/**
 * Customer directory for Sharma Tours & Travels.
 * Deduplicated primarily by normalized 10-digit/E.164 phone number.
 */
const tourCustomerSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, index: true },
    phone: { type: String, required: true, trim: true, unique: true, index: true },
    whatsappWaId: { type: String, default: '', trim: true, index: true },
    email: { type: String, default: '', trim: true, lowercase: true },
    city: { type: String, default: '', trim: true },
    state: { type: String, default: '', trim: true },
    address: { type: String, default: '', trim: true },
    gstin: { type: String, default: '', trim: true, uppercase: true },
    idType: {
      type: String,
      enum: ['aadhar', 'pan', 'passport', 'driving_license', 'voter_id', 'other', ''],
      default: '',
    },
    idNumber: { type: String, default: '', trim: true },
    idDocumentUrl: { type: String, default: '' },
    tags: { type: [String], default: [] },
    notes: { type: String, default: '', trim: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TourCustomer', tourCustomerSchema);
