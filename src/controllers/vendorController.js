const { z } = require('zod');
const Vendor = require('../models/Vendor');
const Booking = require('../models/Booking');
const ApiError = require('../utils/ApiError');
const { logAudit } = require('../services/auditService');

const vendorSchema = z.object({
  name: z.string().trim().min(2, 'Vendor name is required'),
  code: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().trim().min(2, 'Vendor code is required').optional()
  ),
  type: z.enum(['travel_agency', 'ota', 'corporate', 'event', 'other']).optional(),
  contactPerson: z.string().trim().optional().default(''),
  phone: z.string().trim().optional().default(''),
  email: z.string().trim().email('Invalid email').optional().or(z.literal('')).default(''),
  gstNumber: z.string().trim().optional().default(''),
  address: z.string().trim().optional().default(''),
  commissionPercent: z.coerce.number().min(0).max(100).optional().default(0),
  notes: z.string().trim().optional().default(''),
  isActive: z.boolean().optional().default(true),
});

async function generateVendorCode(name) {
  const base = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 5) || 'VEN';
  for (let index = 1; index <= 99; index += 1) {
    const code = `${base}-${String(index).padStart(2, '0')}`;
    if (!(await Vendor.exists({ code }))) return code;
  }
  return `${base}-${Date.now().toString().slice(-6)}`;
}

async function listVendors(req, res, next) {
  try {
    const { search, isActive } = req.query;
    const filter = {};
    if (search) {
      filter.$or = [
        { name: new RegExp(search.trim(), 'i') },
        { code: new RegExp(search.trim(), 'i') },
        { contactPerson: new RegExp(search.trim(), 'i') },
        { phone: new RegExp(search.trim(), 'i') },
      ];
    }
    if (isActive !== undefined && isActive !== '') filter.isActive = isActive === 'true';

    const vendors = await Vendor.find(filter)
      .populate('createdBy', 'name employeeCode')
      .sort({ name: 1 });

    const vendorIds = vendors.map((v) => v._id);
    const vendorBookings = vendorIds.length
      ? await Booking.find({ vendorId: { $in: vendorIds } }).select(
          'vendorId status guestName guestPhone guestCount amountToPay advanceAmount rooms'
        )
      : [];

    const statsByVendor = new Map();
    for (const b of vendorBookings) {
      if (!b.vendorId) continue;
      const vid = b.vendorId.toString();
      if (!statsByVendor.has(vid)) {
        statsByVendor.set(vid, {
          bookingCount: 0,
          cancelledCount: 0,
          totalRooms: 0,
          totalGuests: 0,
          totalRevenue: 0,
        });
      }
      const st = statsByVendor.get(vid);
      if (b.status === 'cancelled') {
        st.cancelledCount += 1;
        continue;
      }
      st.bookingCount += 1;
      const activeRooms = (b.rooms || []).filter((r) => r.status !== 'cancelled');
      st.totalRooms += activeRooms.length;
      const guestsInBooking = activeRooms.reduce(
        (sum, r) => sum + ((r.guests && r.guests.length) || r.guestCount || 1),
        0
      );
      st.totalGuests += Math.max(guestsInBooking, b.guestCount || 1);
      st.totalRevenue += b.amountToPay || 0;
    }

    const enriched = vendors.map((v) => {
      const obj = v.toObject();
      const st = statsByVendor.get(v._id.toString()) || {
        bookingCount: 0,
        cancelledCount: 0,
        totalRooms: 0,
        totalGuests: 0,
        totalRevenue: 0,
      };
      return {
        ...obj,
        ...st,
        commissionEarned: Math.round((st.totalRevenue * (v.commissionPercent || 0)) / 100),
      };
    });

    res.json({ success: true, data: enriched });
  } catch (err) {
    next(err);
  }
}

async function createVendor(req, res, next) {
  try {
    const code = req.body.code ? req.body.code.toUpperCase() : await generateVendorCode(req.body.name);
    if (await Vendor.exists({ code })) throw new ApiError(409, `Vendor code ${code} already exists`);

    const vendor = await Vendor.create({ ...req.body, code, createdBy: req.user._id });
    await logAudit({
      actor: req.user,
      action: 'CREATE_VENDOR',
      entityType: 'Vendor',
      entityId: vendor._id,
      summary: `${req.user.name} created vendor ${vendor.name}`,
      metadata: { code: vendor.code, type: vendor.type },
      ipAddress: req.ip,
    });
    res.status(201).json({ success: true, data: vendor });
  } catch (err) {
    next(err);
  }
}

async function updateVendor(req, res, next) {
  try {
    const vendor = await Vendor.findById(req.params.id);
    if (!vendor) throw new ApiError(404, 'Vendor not found');

    if (req.body.code) req.body.code = req.body.code.toUpperCase();
    if (req.body.code && req.body.code !== vendor.code) {
      if (await Vendor.exists({ code: req.body.code })) throw new ApiError(409, `Vendor code ${req.body.code} already exists`);
    }

    Object.assign(vendor, req.body);
    await vendor.save();
    await logAudit({
      actor: req.user,
      action: 'UPDATE_VENDOR',
      entityType: 'Vendor',
      entityId: vendor._id,
      summary: `${req.user.name} updated vendor ${vendor.name}`,
      metadata: req.body,
      ipAddress: req.ip,
    });
    res.json({ success: true, data: vendor });
  } catch (err) {
    next(err);
  }
}

async function getVendorBookings(req, res, next) {
  try {
    const vendor = await Vendor.findById(req.params.id);
    if (!vendor) throw new ApiError(404, 'Vendor not found');
    const bookings = await Booking.find({ vendorId: vendor._id })
      .populate('vendorId', 'name code')
      .populate('rooms.roomId', 'roomNumber floor type status')
      .sort({ createdAt: -1, checkInAt: -1 });

    const guests = [];
    let bookingCount = 0;
    let cancelledCount = 0;
    let totalRooms = 0;
    let totalGuests = 0;
    let totalRevenue = 0;
    let totalPaid = 0;

    for (const b of bookings) {
      const activeRooms = (b.rooms || []).filter((r) => r.status !== 'cancelled');
      if (b.status === 'cancelled') {
        cancelledCount += 1;
      } else {
        bookingCount += 1;
        totalRooms += activeRooms.length;
        totalRevenue += b.amountToPay || 0;
        totalPaid += b.advanceAmount || 0;
      }

      let bookingGuestSeen = 0;
      for (let rIdx = 0; rIdx < (b.rooms || []).length; rIdx += 1) {
        const r = b.rooms[rIdx];
        const roomLabel = r.roomId?.roomNumber
          ? `Room ${r.roomId.roomNumber} (${r.roomType})`
          : `Room ${rIdx + 1} (${r.roomType})`;
        const list =
          Array.isArray(r.guests) && r.guests.length > 0
            ? r.guests
            : [
                {
                  name: r.guestName || b.guestName,
                  phone: r.guestPhone || b.guestPhone,
                  idType: r.idType || b.idType,
                  idNumber: r.idNumber || b.idNumber,
                  idDocumentUrl: r.idDocumentUrl || b.idDocumentUrl,
                },
              ];

        for (const g of list) {
          if (!g.name) continue;
          bookingGuestSeen += 1;
          guests.push({
            bookingId: b._id,
            bookingNumber: b.bookingNumber,
            vendorReference: b.vendorReference || '',
            bookingStatus: b.status,
            roomStatus: r.status,
            roomLabel,
            checkInAt: b.checkInAt,
            checkOutAt: b.checkOutAt,
            name: g.name,
            phone: g.phone || b.guestPhone || '',
            idType: g.idType || '',
            idNumber: g.idNumber || '',
            idDocumentUrl: g.idDocumentUrl || '',
          });
        }
      }
      if (b.status !== 'cancelled') {
        totalGuests += Math.max(bookingGuestSeen, b.guestCount || 1);
      }
    }

    const commissionEarned = Math.round(
      (totalRevenue * (vendor.commissionPercent || 0)) / 100
    );

    res.json({
      success: true,
      data: {
        vendor,
        summary: {
          bookingCount,
          cancelledCount,
          totalRooms,
          totalGuests,
          totalRevenue,
          totalPaid,
          commissionEarned,
        },
        bookings,
        guests,
      },
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { vendorSchema, listVendors, createVendor, updateVendor, getVendorBookings };
