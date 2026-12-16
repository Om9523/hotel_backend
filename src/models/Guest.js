const mongoose = require('mongoose');

const guestSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, index: true },
    phone: { type: String, default: '', trim: true, index: true },
    address: { type: String, default: '', trim: true },
    email: { type: String, default: '', trim: true, lowercase: true },
    idType: {
      type: String,
      enum: ['aadhar', 'pan', 'passport', 'driving_license', 'voter_id', 'other', ''],
      default: '',
    },
    idNumber: { type: String, default: '', trim: true },
    idDocumentUrl: { type: String, default: '' },
    idDocumentPublicId: { type: String, default: '' },
    nationality: { type: String, default: 'Indian', trim: true },
    notes: { type: String, default: '', trim: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

guestSchema.index({ name: 1, phone: 1 });

module.exports = mongoose.model('Guest', guestSchema);
