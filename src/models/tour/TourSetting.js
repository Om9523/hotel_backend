const mongoose = require('mongoose');

/**
 * Singleton settings document for Vion Holidays.
 * Kept strictly separate from Hotel's Setting (hotel_config).
 */
const tourSettingSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: 'tour_config',
      unique: true,
    },
    agencyName: {
      type: String,
      default: 'Vion Holidays',
      trim: true,
    },
    phone: { type: String, default: '+91 98100 00000', trim: true },
    email: { type: String, default: 'holidays@vionholidays.in', trim: true },
    address: { type: String, default: 'Connaught Place, New Delhi', trim: true },
    state: { type: String, default: 'Delhi', trim: true },
    gstin: { type: String, default: '', trim: true, uppercase: true },
    sacCode: { type: String, default: '998552', trim: true },
    defaultGstPercent: {
      type: Number,
      default: 5,
      min: 0,
      max: 28,
    },
    defaultMarkupPercent: {
      type: Number,
      default: 15,
      min: 0,
      max: 100,
    },
    defaultInclusions: {
      type: [String],
      default: [
        'Accommodation on twin/double sharing basis as per itinerary',
        'Meals as specified in the hotel meal plan',
        'Private AC vehicle for transfers and sightseeing as per plan',
        'All toll taxes, parking, and driver allowances',
      ],
    },
    defaultExclusions: {
      type: [String],
      default: [
        'Airfare / Train tickets unless explicitly mentioned',
        'Monument entry fees, camera charges, and adventure activities not listed',
        'Personal expenses such as laundry, tips, and room service',
      ],
    },
    defaultTerms: {
      type: String,
      default: 'Check-in 12:00 PM / Check-out 11:00 AM. Booking is confirmed upon receipt of advance payment.',
    },
    defaultCancellationPolicy: {
      type: String,
      default: '15+ days prior: 10% fee | 7-14 days prior: 50% fee | Under 7 days / No-show: Non-refundable.',
    },
    roundRobinIndex: {
      type: Number,
      default: 0,
    },
    whatsappAutoReplyEnabled: {
      type: Boolean,
      default: true,
    },
    whatsappAutoReplyText: {
      type: String,
      default:
        'Namaste! Thank you for contacting Vion Holidays. Our travel advisor has received your package inquiry and will connect with you shortly.',
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

tourSettingSchema.statics.getConfig = async function getConfig() {
  let doc = await this.findOne({ key: 'tour_config' });
  if (!doc) {
    doc = await this.create({ key: 'tour_config' });
  } else if (doc.agencyName === 'Sharma Tours & Travels') {
    doc.agencyName = 'Vion Holidays';
    if (doc.email === 'holidays@sharmatours.in') doc.email = 'holidays@vionholidays.in';
    if (doc.whatsappAutoReplyText?.includes('Sharma Tours & Travels')) {
      doc.whatsappAutoReplyText = doc.whatsappAutoReplyText.replace(
        'Sharma Tours & Travels',
        'Vion Holidays'
      );
    }
    await doc.save();
  }
  return doc;
};

module.exports = mongoose.model('TourSetting', tourSettingSchema);
