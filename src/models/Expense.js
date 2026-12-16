const mongoose = require('mongoose');

const expenseSchema = new mongoose.Schema(
  {
    expenseNumber: { type: String, required: true, unique: true, index: true },
    category: {
      type: String,
      enum: ['utilities', 'food_supplies', 'housekeeping', 'maintenance', 'salary', 'marketing', 'vendor_commission', 'water_bottle', 'transport', 'other'],
      required: true,
      index: true,
    },
    description: { type: String, required: true, trim: true },
    amount: { type: Number, required: true, min: 0 },
    paymentMethod: {
      type: String,
      enum: ['cash', 'upi', 'card', 'bank_transfer', 'online', 'other'],
      default: 'cash',
    },
    referenceNumber: { type: String, default: '', trim: true },
    expenseDate: { type: Date, default: Date.now, index: true },
    vendorName: { type: String, default: '', trim: true },
    isRecurring: { type: Boolean, default: false },
    notes: { type: String, default: '', trim: true },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Expense', expenseSchema);
