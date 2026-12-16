const mongoose = require('mongoose');

/**
 * Customer GST Tax Invoice for a TourBooking.
 */
const tourInvoiceSchema = new mongoose.Schema(
  {
    invoiceNumber: { type: String, required: true, unique: true, index: true },
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourBooking',
      required: true,
      index: true,
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourCustomer',
      required: true,
    },
    customerName: { type: String, required: true, trim: true },
    customerPhone: { type: String, default: '', trim: true },
    customerAddress: { type: String, default: '', trim: true },
    customerGstin: { type: String, default: '', trim: true, uppercase: true },
    placeOfSupplyState: { type: String, default: '', trim: true },
    sacCode: { type: String, default: '998552', trim: true },
    taxableAmount: { type: Number, required: true, min: 0 },
    gstPercent: { type: Number, required: true, min: 0 },
    cgst: { type: Number, default: 0, min: 0 },
    sgst: { type: Number, default: 0, min: 0 },
    igst: { type: Number, default: 0, min: 0 },
    totalAmount: { type: Number, required: true, min: 0 },
    status: {
      type: String,
      enum: ['issued', 'partially_paid', 'paid', 'cancelled'],
      default: 'issued',
    },
    notes: { type: String, default: '', trim: true },
    issuedAt: { type: Date, default: Date.now },
    issuedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TourInvoice', tourInvoiceSchema);
