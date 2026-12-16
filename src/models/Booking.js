const mongoose = require('mongoose');

const bookingGuestSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  phone: { type: String, default: '', trim: true },
  address: { type: String, default: '', trim: true },
  idType: { type: String, enum: ['aadhar', 'pan', 'passport', 'driving_license', 'voter_id', 'other', ''], default: '' },
  idNumber: { type: String, default: '', trim: true },
  idDocumentUrl: { type: String, default: '' },
}, { _id: true });

const bookingRoomSchema = new mongoose.Schema(
  {
    roomId: { type: mongoose.Schema.Types.ObjectId, ref: 'Room', default: null },
    roomType: {
      type: String,
      enum: ['Standard', 'Deluxe', 'Executive', 'Suite'],
      required: true,
    },
    guestName: { type: String, default: '', trim: true },
    guestPhone: { type: String, default: '', trim: true },
    guestAddress: { type: String, default: '', trim: true },
    idType: { type: String, enum: ['aadhar', 'pan', 'passport', 'driving_license', 'voter_id', 'other', ''], default: '' },
    idNumber: { type: String, default: '', trim: true },
    idDocumentUrl: { type: String, default: '' },
    guestCount: { type: Number, default: 1, min: 1, max: 10 },
    guests: { type: [bookingGuestSchema], default: [] },
    guestIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Guest' }],
    ratePerNight: { type: Number, default: 0, min: 0 },
    discountAmount: { type: Number, default: 0, min: 0 },
    amountToPay: { type: Number, default: 0, min: 0 },
    status: {
      type: String,
      enum: ['pending', 'allocated', 'checked_in', 'cancelled'],
      default: 'pending',
    },
    stayId: { type: mongoose.Schema.Types.ObjectId, ref: 'Stay', default: null },
  },
  { _id: true }
);

const bookingSchema = new mongoose.Schema(
  {
    bookingNumber: { type: String, required: true, unique: true, index: true },
    source: { type: String, enum: ['direct', 'vendor'], required: true, default: 'direct' },
    vendorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Vendor', default: null, index: true },
    vendorReference: { type: String, default: '', trim: true },
    guestName: { type: String, required: true, trim: true },
    guestPhone: { type: String, default: '', trim: true },
    guestAddress: { type: String, default: '', trim: true },
    idType: { type: String, enum: ['aadhar', 'pan', 'passport', 'driving_license', 'voter_id', 'other', ''], default: '' },
    idNumber: { type: String, default: '', trim: true },
    idDocumentUrl: { type: String, default: '' },
    guestCount: { type: Number, default: 1, min: 1 },
    checkInAt: { type: Date, required: true, index: true },
    checkOutAt: { type: Date, required: true, index: true },
    status: {
      type: String,
      enum: ['tentative', 'confirmed', 'checked_in', 'cancelled', 'no_show'],
      default: 'tentative',
      index: true,
    },
    advanceAmount: { type: Number, default: 0, min: 0 },
    paymentStatus: {
      type: String,
      enum: ['not_paid', 'partial', 'paid'],
      default: 'not_paid',
    },
    notes: { type: String, default: '', trim: true },
    rooms: { type: [bookingRoomSchema], default: [] },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    cancelledAt: { type: Date, default: null },
    cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    discountAmount: { type: Number, default: 0, min: 0 },
    grossAmount: { type: Number, default: 0, min: 0 },
    amountToPay: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Booking', bookingSchema);
