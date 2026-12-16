const crypto = require('crypto');
const { uploadBufferToCloudinary } = require('../config/cloudinary');
const ApiError = require('../utils/ApiError');
const Guest = require('../models/Guest');
const Stay = require('../models/Stay');
const Payment = require('../models/Payment');

function idString(value) {
  if (!value) return '';
  return value._id ? value._id.toString() : value.toString();
}

async function listGuests(req, res, next) {
  try {
    const guests = await Guest.find().sort({ name: 1 });
    const guestIds = guests.map((guest) => guest._id);
    const stays = await Stay.find({ $or: [{ guestId: { $in: guestIds } }, { 'guests.guestId': { $in: guestIds } }] })
      .populate('roomId', 'roomNumber floor type status')
      .populate({ path: 'bookingId', select: 'bookingNumber source vendorId checkInAt checkOutAt', populate: { path: 'vendorId', select: 'name code' } })
      .sort({ checkInAt: -1 });
    const stayIds = stays.map((stay) => stay._id);
    const bookingIds = [...new Set(stays.map((stay) => idString(stay.bookingId)).filter(Boolean))];
    const payments = await Payment.find({ $or: [{ stayId: { $in: stayIds } }, { bookingId: { $in: bookingIds } }] }).sort({ paidAt: -1 });
    const paymentsByStay = new Map();
    for (const payment of payments) {
      if (!payment.stayId) continue;
      const key = payment.stayId.toString();
      paymentsByStay.set(key, [...(paymentsByStay.get(key) || []), payment]);
    }
    const data = guests.map((guest) => {
      const guestStays = stays.filter((stay) => stay.guestId?.toString() === guest._id.toString() || stay.guests.some((occupant) => occupant.guestId?.toString() === guest._id.toString()));
      return {
        ...guest.toObject(),
        stays: guestStays.map((stay) => ({
          ...stay.toObject(),
          payments: [
            ...(paymentsByStay.get(stay._id.toString()) || []),
            ...payments.filter((payment) => idString(payment.bookingId) === idString(stay.bookingId) && !payment.stayId),
          ].sort((a, b) => new Date(b.paidAt) - new Date(a.paidAt)),
        })),
      };
    });
    res.json({ success: true, data });
  } catch (err) { next(err); }
}

async function uploadPhotoId(req, res, next) {
  try {
    if (!req.file) throw new ApiError(400, 'Photo ID image is required');

    const publicId = `guest_photo_id_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const uploaded = await uploadBufferToCloudinary(req.file.buffer, {
      folder: 'hotel-raj-residency/guest-photo-ids',
      publicId,
      resourceType: req.file.mimetype === 'application/pdf' ? 'auto' : 'image',
      fileExtension: req.file.mimetype === 'application/pdf' ? 'pdf' : (req.file.mimetype.split('/')[1] || 'jpg').replace('jpeg', 'jpg'),
    });

    res.status(201).json({
      success: true,
      data: {
        url: uploaded.secure_url,
        publicId: uploaded.public_id,
        bytes: uploaded.bytes || req.file.size,
      },
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { listGuests, uploadPhotoId };
