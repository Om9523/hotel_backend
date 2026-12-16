const mongoose = require('mongoose');

const hotelSeasonRateSchema = new mongoose.Schema(
  {
    roomCategory: { type: String, required: true, trim: true }, // e.g., Standard, Deluxe, Super Deluxe
    mealPlan: { type: String, enum: ['EP', 'CP', 'MAP', 'AP'], default: 'MAP' },
    seasonName: { type: String, default: 'Standard', trim: true }, // Peak, Off-Season, Festive
    validFrom: { type: Date, required: true },
    validTo: { type: Date, required: true },
    baseRatePerNight: { type: Number, required: true, min: 0 }, // Internal supplier cost for double occupancy
    extraBedRate: { type: Number, default: 0, min: 0 },
    childRate: { type: Number, default: 0, min: 0 },
  },
  { _id: true }
);

/**
 * Partner hotels master for tour packages, with seasonal room/meal-plan rates.
 */
const tourHotelSchema = new mongoose.Schema(
  {
    destinationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourDestination',
      required: true,
      index: true,
    },
    vendorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TourVendor',
      default: null,
      index: true,
    },
    name: { type: String, required: true, trim: true, index: true },
    starRating: { type: Number, min: 1, max: 5, default: 3 },
    address: { type: String, default: '', trim: true },
    phone: { type: String, default: '', trim: true },
    email: { type: String, default: '', trim: true, lowercase: true },
    seasonRates: { type: [hotelSeasonRateSchema], default: [] },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TourHotel', tourHotelSchema);
