const { z } = require('zod');
const crypto = require('crypto');
const Booking = require('../models/Booking');
const Vendor = require('../models/Vendor');
const Room = require('../models/Room');
const Stay = require('../models/Stay');
const Guest = require('../models/Guest');
const Payment = require('../models/Payment');
const ApiError = require('../utils/ApiError');
const { logAudit } = require('../services/auditService');
const { createNotification } = require('../services/notificationService');

const bookingGuestSchema = z.object({
  name: z.string().trim().min(2, 'Guest name is required'),
  phone: z.string().trim().optional().default(''),
  address: z.string().trim().optional().default(''),
  idType: z.enum(['aadhar', 'pan', 'passport', 'driving_license', 'voter_id', 'other', '']).optional().default(''),
  idNumber: z.string().trim().optional().default(''),
  idDocumentUrl: z.string().trim().optional().default(''),
});

const roomRequestSchema = z.object({
  roomType: z.enum(['Standard', 'Deluxe', 'Executive', 'Suite']),
  guestName: z.string().trim().optional().default(''),
  guestPhone: z.string().trim().optional().default(''),
  guestAddress: z.string().trim().optional().default(''),
  idType: z.enum(['aadhar', 'pan', 'passport', 'driving_license', 'voter_id', 'other', '']).optional().default(''),
  idNumber: z.string().trim().optional().default(''),
  idDocumentUrl: z.string().trim().optional().default(''),
  guestCount: z.coerce.number().int().min(1).max(10).optional().default(1),
  ratePerNight: z.coerce.number().min(0).optional().default(0),
  discountAmount: z.coerce.number().min(0).optional().default(0),
  amountToPay: z.coerce.number().min(0).optional().default(0),
  guests: z.array(bookingGuestSchema).max(10).optional().default([]),
});

const createBookingSchema = z.object({
  source: z.enum(['direct', 'vendor']).optional().default('direct'),
  vendorId: z.string().min(1).optional(),
  vendorReference: z.string().trim().optional().default(''),
  guestName: z.string().trim().min(2, 'Guest name is required'),
  guestPhone: z.string().trim().optional().default(''),
  guestAddress: z.string().trim().optional().default(''),
  idType: z.enum(['aadhar', 'pan', 'passport', 'driving_license', 'voter_id', 'other', '']).optional().default(''),
  idNumber: z.string().trim().optional().default(''),
  idDocumentUrl: z.string().trim().optional().default(''),
  discountAmount: z.coerce.number().min(0).optional().default(0),
  grossAmount: z.coerce.number().min(0).optional().default(0),
  amountToPay: z.coerce.number().min(0).optional().default(0),
  guestCount: z.coerce.number().int().min(1).optional().default(1),
  checkInAt: z.string().datetime({ offset: true }),
  checkOutAt: z.string().datetime({ offset: true }),
  status: z.enum(['tentative', 'confirmed']).optional().default('tentative'),
  advanceAmount: z.coerce.number().min(0).optional().default(0),
  advancePaymentMethod: z.enum(['cash', 'upi', 'card', 'bank_transfer', 'online', 'other']).optional().default('cash'),
  advanceReferenceNumber: z.string().trim().optional().default(''),
  paymentStatus: z.enum(['not_paid', 'partial', 'paid']).optional().default('not_paid'),
  notes: z.string().trim().optional().default(''),
  rooms: z.array(roomRequestSchema).min(1, 'At least one room is required').max(20),
});

const updateBookingSchema = z.object({
  guestName: z.string().trim().min(2).optional(),
  guestPhone: z.string().trim().optional(),
  guestAddress: z.string().trim().optional(),
  idType: z.enum(['aadhar', 'pan', 'passport', 'driving_license', 'voter_id', 'other', '']).optional(),
  idNumber: z.string().trim().optional(),
  idDocumentUrl: z.string().trim().optional(),
  discountAmount: z.coerce.number().min(0).optional(),
  grossAmount: z.coerce.number().min(0).optional(),
  amountToPay: z.coerce.number().min(0).optional(),
  guestCount: z.coerce.number().int().min(1).optional(),
  checkInAt: z.string().datetime({ offset: true }).optional(),
  checkOutAt: z.string().datetime({ offset: true }).optional(),
  status: z.enum(['tentative', 'confirmed', 'no_show']).optional(),
  vendorId: z.string().nullable().optional(),
  vendorReference: z.string().trim().optional(),
  advanceAmount: z.coerce.number().min(0).optional(),
  paymentStatus: z.enum(['not_paid', 'partial', 'paid']).optional(),
  notes: z.string().trim().optional(),
});

const updateRoomGuestsSchema = z.object({
  guests: z.array(bookingGuestSchema).min(1, 'At least one guest is required').max(10),
});

const checkInBookingRoomSchema = z.object({
  amountReceived: z.coerce.number().min(0).optional().default(0),
  paymentMethod: z.enum(['cash', 'upi', 'card', 'bank_transfer', 'online', 'other']).optional().default('cash'),
  paymentReference: z.string().trim().optional().default(''),
  guests: z.array(bookingGuestSchema).max(10).optional(),
});

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function generateBookingNumber() {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `BK-${date}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

async function findAvailableRooms(checkInAt, checkOutAt, type, excludedBookingId = null) {
  const checkIn = new Date(checkInAt);
  const checkOut = new Date(checkOutAt);

  // Only rooms that housekeeping has released for sale can be allocated.
  const roomFilter = { status: 'available' };
  if (type) roomFilter.type = type;
  const rooms = await Room.find(roomFilter).sort({ floor: 1, roomNumber: 1 });

  const bookingFilter = {
    status: { $in: ['tentative', 'confirmed', 'checked_in'] },
    checkInAt: { $lt: checkOut },
    checkOutAt: { $gt: checkIn },
  };
  if (excludedBookingId) bookingFilter._id = { $ne: excludedBookingId };
  const bookings = await Booking.find(bookingFilter).select('rooms');

  const reservedRoomIds = new Set();
  for (const booking of bookings) {
    for (const bookingRoom of booking.rooms) {
      if (bookingRoom.roomId && bookingRoom.status !== 'cancelled') {
        reservedRoomIds.add(bookingRoom.roomId.toString());
      }
    }
  }

  const activeStays = await Stay.find({
    status: 'active',
    checkInAt: { $lt: checkOut },
    expectedCheckOutAt: { $gt: checkIn },
  }).select('roomId');
  for (const stay of activeStays) reservedRoomIds.add(stay.roomId.toString());

  return rooms.filter((room) => !reservedRoomIds.has(room._id.toString()));
}

async function countReservableRoomsByType(checkInAt, checkOutAt) {
  const inventory = await Room.find({ status: { $ne: 'out_of_order' } }).select('_id type status');
  const bookingFilter = {
    status: { $in: ['tentative', 'confirmed', 'checked_in'] },
    checkInAt: { $lt: checkOutAt }, checkOutAt: { $gt: checkInAt },
  };
  const overlappingBookings = await Booking.find(bookingFilter).select('rooms');
  const overlappingStays = await Stay.find({
    status: 'active', checkInAt: { $lt: checkOutAt }, expectedCheckOutAt: { $gt: checkInAt },
  }).select('roomId');
  const arrivalIsFuture = new Date(checkInAt).getTime() > Date.now() + 24 * 60 * 60 * 1000;
  const reservedRoomIds = new Set(overlappingStays.map((stay) => stay.roomId.toString()));
  const unallocatedByType = {};
  for (const booking of overlappingBookings) {
    for (const room of booking.rooms) {
      if (room.status === 'cancelled') continue;
      if (room.roomId) reservedRoomIds.add(room.roomId.toString());
      else unallocatedByType[room.roomType] = (unallocatedByType[room.roomType] || 0) + 1;
    }
  }
  const counts = {};
  for (const room of inventory) {
    if (room.status !== 'available' && !(arrivalIsFuture && ['cleaning', 'ready', 'occupied'].includes(room.status))) continue;
    if (room.status === 'occupied' && !overlappingStays.some((stay) => stay.roomId.toString() === room._id.toString())) continue;
    if (reservedRoomIds.has(room._id.toString())) continue;
    counts[room.type] = (counts[room.type] || 0) + 1;
  }
  for (const [type, reserved] of Object.entries(unallocatedByType)) counts[type] = Math.max(0, (counts[type] || 0) - reserved);
  return counts;
}

async function getAvailability(req, res, next) {
  try {
    const checkInAt = new Date(req.query.checkInAt);
    const checkOutAt = new Date(req.query.checkOutAt);
    if (Number.isNaN(checkInAt.getTime()) || Number.isNaN(checkOutAt.getTime())) {
      throw new ApiError(400, 'Valid check-in and check-out dates are required');
    }
    if (checkOutAt <= checkInAt) throw new ApiError(400, 'Check-out must be after check-in');

    const rooms = await findAvailableRooms(checkInAt, checkOutAt, req.query.type);
    res.json({ success: true, data: rooms });
  } catch (err) {
    next(err);
  }
}

async function listBookings(req, res, next) {
  try {
    const { status, source, vendorId, search, date } = req.query;
    const filter = {};
    if (status) filter.status = status;
    if (source) filter.source = source;
    if (vendorId) filter.vendorId = vendorId;
    if (search) {
      filter.$or = [
        { bookingNumber: new RegExp(search.trim(), 'i') },
        { guestName: new RegExp(search.trim(), 'i') },
        { guestPhone: new RegExp(search.trim(), 'i') },
        { vendorReference: new RegExp(search.trim(), 'i') },
      ];
    }
    if (date) {
      const from = new Date(`${date}T00:00:00.000Z`);
      const to = new Date(`${date}T23:59:59.999Z`);
      filter.checkInAt = { $gte: from, $lte: to };
    }

    const bookings = await Booking.find(filter)
      .populate('vendorId', 'name code type phone')
      .populate('rooms.roomId', 'roomNumber floor type status')
      .populate('createdBy', 'name employeeCode')
      .sort({ checkInAt: 1, createdAt: -1 });
    res.json({ success: true, data: bookings });
  } catch (err) {
    next(err);
  }
}

async function getBooking(req, res, next) {
  try {
    const booking = await Booking.findById(req.params.id)
      .populate('vendorId', 'name code type phone email')
      .populate('rooms.roomId', 'roomNumber floor type status ratePerNight')
      .populate('rooms.stayId')
      .populate('createdBy cancelledBy updatedBy', 'name employeeCode');
    if (!booking) throw new ApiError(404, 'Booking not found');
    res.json({ success: true, data: booking });
  } catch (err) {
    next(err);
  }
}

async function createBooking(req, res, next) {
  try {
    const checkInAt = new Date(req.body.checkInAt);
    const checkOutAt = new Date(req.body.checkOutAt);
    if (checkOutAt <= checkInAt) throw new ApiError(400, 'Check-out must be after check-in');

    let vendorId = null;
    if (req.body.source === 'vendor') {
      if (!req.body.vendorId) throw new ApiError(400, 'Vendor is required for vendor bookings');
      const vendor = await Vendor.findOne({ _id: req.body.vendorId, isActive: true });
      if (!vendor) throw new ApiError(404, 'Active vendor not found');
      vendorId = vendor._id;
    }

    const requestedByType = req.body.rooms.reduce((counts, room) => {
      counts[room.roomType] = (counts[room.roomType] || 0) + 1;
      return counts;
    }, {});
    const reservableCounts = await countReservableRoomsByType(checkInAt, checkOutAt);
    for (const [type, requestedCount] of Object.entries(requestedByType)) {
      const freeCount = reservableCounts[type] || 0;
      if (requestedCount > freeCount) {
        throw new ApiError(409, `Only ${freeCount} ${type} room(s) can be reserved for those dates`);
      }
    }

    const nights = Math.max(1, Math.ceil((checkOutAt - checkInAt) / 86400000));
    const categoryRooms = await Room.find({ status: { $ne: 'out_of_order' } }).select('type ratePerNight');
    const minRateByType = {};
    for (const r of categoryRooms) {
      if (minRateByType[r.type] === undefined || r.ratePerNight < minRateByType[r.type]) {
        minRateByType[r.type] = r.ratePerNight;
      }
    }

    const rooms = await Promise.all(req.body.rooms.map(async (roomRequest, roomIndex) => {
      const normalizedGuests = (roomRequest.guests || []).filter((g) => g.name && g.name.trim());
      const primaryGuest = normalizedGuests[0];
      const fallbackLeadDoc = roomIndex === 0 ? req.body.idDocumentUrl : '';
      const ratePerNight = Number(roomRequest.ratePerNight) > 0
        ? Number(roomRequest.ratePerNight)
        : (minRateByType[roomRequest.roomType] || 0);
      const roomGross = ratePerNight * nights;
      const roomDiscount = Math.min(Math.max(0, Number(roomRequest.discountAmount) || 0), roomGross);
      const roomAmountToPay = Math.max(0, roomGross - roomDiscount);
      return {
        roomId: null,
        roomType: roomRequest.roomType,
        guestName: primaryGuest?.name || roomRequest.guestName || req.body.guestName,
        guestPhone: primaryGuest?.phone || roomRequest.guestPhone || req.body.guestPhone,
        guestAddress: primaryGuest?.address || roomRequest.guestAddress || req.body.guestAddress,
        idType: primaryGuest?.idType || roomRequest.idType || (roomIndex === 0 ? req.body.idType : ''),
        idNumber: primaryGuest?.idNumber || roomRequest.idNumber || (roomIndex === 0 ? req.body.idNumber : ''),
        idDocumentUrl: primaryGuest?.idDocumentUrl || roomRequest.idDocumentUrl || fallbackLeadDoc,
        guestCount: normalizedGuests.length || roomRequest.guestCount || req.body.guestCount,
        guests: normalizedGuests,
        ratePerNight,
        discountAmount: roomDiscount,
        amountToPay: roomAmountToPay,
        status: 'pending',
      };
    }));

    const hasPerRoomDiscount = rooms.some((r) => (r.discountAmount || 0) > 0);
    const roomsGrossTotal = rooms.reduce((sum, r) => sum + (r.ratePerNight || 0) * nights, 0);
    const finalGross = roomsGrossTotal > 0 ? roomsGrossTotal : (req.body.grossAmount || 0);
    const finalDiscount = hasPerRoomDiscount
      ? rooms.reduce((sum, r) => sum + (r.discountAmount || 0), 0)
      : Math.min(req.body.discountAmount || 0, finalGross);
    const finalAmountToPay = Math.max(0, finalGross - finalDiscount);

    if (req.body.advanceAmount > finalAmountToPay) {
      throw new ApiError(400, 'Advance received cannot exceed the booking amount');
    }

    const bookingNumber = generateBookingNumber();
    const newBooking = new Booking({
      bookingNumber,
      source: req.body.source,
      vendorId,
      vendorReference: req.body.vendorReference,
      guestName: req.body.guestName,
      guestPhone: req.body.guestPhone,
      guestAddress: req.body.guestAddress,
      idType: req.body.idType,
      idNumber: req.body.idNumber,
      idDocumentUrl: req.body.idDocumentUrl,
      guestCount: req.body.guestCount,
      checkInAt,
      checkOutAt,
      status: 'tentative',
      advanceAmount: req.body.advanceAmount,
      grossAmount: finalGross,
      discountAmount: finalDiscount,
      amountToPay: finalAmountToPay,
      paymentStatus: req.body.advanceAmount <= 0 ? 'not_paid' : (finalAmountToPay > 0 && req.body.advanceAmount >= finalAmountToPay ? 'paid' : 'partial'),
      notes: req.body.notes,
      rooms,
      createdBy: req.user._id,
    });
    await newBooking.save();

    if (req.body.advanceAmount > 0) {
      const receiptNumber = `RCPT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      await Payment.create({
        receiptNumber,
        bookingId: newBooking._id,
        payerName: newBooking.guestName,
        payerPhone: newBooking.guestPhone,
        type: 'advance',
        direction: 'received',
        amount: req.body.advanceAmount,
        paymentMethod: req.body.advancePaymentMethod || 'cash',
        referenceNumber: req.body.advanceReferenceNumber || '',
        paidAt: new Date(),
        notes: 'Advance recorded during booking creation',
        receivedBy: req.user._id,
      });
      newBooking.paymentStatus = req.body.amountToPay > 0 && req.body.advanceAmount >= req.body.amountToPay ? 'paid' : 'partial';
      await newBooking.save();
    }

    const booking = await Booking.findById(newBooking._id)
      .populate('vendorId', 'name code type phone email')
      .populate('rooms.roomId', 'roomNumber floor type status ratePerNight')
      .populate('rooms.stayId')
      .populate('createdBy cancelledBy updatedBy', 'name employeeCode');

    await createNotification({
      targetRole: 'manager',
      type: req.body.source === 'direct' ? 'new_booking' : 'vendor_new_booking',
      title: req.body.source === 'direct' ? 'New Advance Booking' : 'New Vendor Booking',
      message: `${booking.bookingNumber} · ${booking.guestName} (${booking.rooms.length} room${booking.rooms.length > 1 ? 's' : ''})`,
      entityType: 'Booking',
      entityId: booking._id,
    }).catch(() => { });

    res.status(201).json({ success: true, data: booking });
  } catch (err) {
    next(err);
  }
}

async function updateBooking(req, res, next) {
  try {
    const booking = await Booking.findById(req.params.id);
    if (!booking) throw new ApiError(404, 'Booking not found');

    const updatedData = {};
    for (const key of Object.keys(req.body)) {
      if (key !== 'rooms' && req.body[key] !== undefined) {
        updatedData[key] = req.body[key];
      }
    }

    if (req.body.rooms) {
      const updatedRooms = await Promise.all(req.body.rooms.map(async (roomRequest) => {
        if (roomRequest.roomId) {
          const room = await Room.findById(roomRequest.roomId);
          if (!room) throw new ApiError(404, `Room not found: ${roomRequest.roomId}`);
          return {
            roomId: room._id,
            roomType: roomRequest.roomType,
            guestName: roomRequest.guestName || req.body.guestName,
            guestPhone: roomRequest.guestPhone || req.body.guestPhone,
            guestAddress: roomRequest.guestAddress || req.body.guestAddress,
            idType: roomRequest.idType || req.body.idType,
            idNumber: roomRequest.idNumber || req.body.idNumber,
            idDocumentUrl: roomRequest.idDocumentUrl || req.body.idDocumentUrl,
            guestCount: roomRequest.guestCount || req.body.guestCount,
            status: roomRequest.status || 'pending',
          };
        } else {
          return {
            roomId: null,
            roomType: roomRequest.roomType,
            guestName: roomRequest.guestName || req.body.guestName,
            guestPhone: roomRequest.guestPhone || req.body.guestPhone,
            guestAddress: roomRequest.guestAddress || req.body.guestAddress,
            idType: roomRequest.idType || req.body.idType,
            idNumber: roomRequest.idNumber || req.body.idNumber,
            idDocumentUrl: roomRequest.idDocumentUrl || req.body.idDocumentUrl,
            guestCount: roomRequest.guestCount || req.body.guestCount,
            status: 'pending',
          };
        }
      }));
      updatedData.rooms = updatedRooms;
    }

    if (req.body.status === 'cancelled' && booking.status !== 'cancelled') {
      updatedData.cancelledAt = new Date();
      updatedData.cancelledBy = req.user._id;
    }

    const updatedBooking = await Booking.findByIdAndUpdate(req.params.id, updatedData, { new: true })
      .populate('vendorId', 'name code type phone email')
      .populate('rooms.roomId', 'roomNumber floor type status ratePerNight')
      .populate('rooms.stayId')
      .populate('createdBy cancelledBy updatedBy', 'name employeeCode');

    res.json({ success: true, data: updatedBooking });
  } catch (err) {
    next(err);
  }
}

async function checkIn(req, res, next) {
  try {
    const booking = await Booking.findById(req.params.id);
    if (!booking) throw new ApiError(404, 'Booking not found');

    if (booking.status !== 'confirmed') {
      throw new ApiError(400, 'Only confirmed bookings can be checked in');
    }

    const guests = await Promise.all(booking.rooms.map(async (room) => {
      const bookingRoom = room;
      const guestName = bookingRoom.guestName || booking.guestName;
      const guestPhone = bookingRoom.guestPhone || booking.guestPhone;
      let guest = guestPhone ? await Guest.findOne({ phone: guestPhone }) : null;
      if (!guest) {
        guest = await Guest.create({
          name: guestName,
          phone: guestPhone,
          address: bookingRoom.guestAddress || booking.guestAddress,
          idType: bookingRoom.idType || booking.idType,
          idNumber: bookingRoom.idNumber || booking.idNumber,
          idDocumentUrl: bookingRoom.idDocumentUrl || booking.idDocumentUrl,
          createdBy: req.user._id,
        });
      }

      const nights = Math.max(1, Math.ceil((booking.checkOutAt - booking.checkInAt) / 86400000));
      const roomRate = room.ratePerNight;
      const discountAmount = booking.discountAmount || 0;
      const amountToPay = booking.amountToPay || Math.max(0, roomRate * nights - discountAmount);
      const stay = await Stay.create({
        roomId: room._id,
        guestId: guest._id,
        guestName,
        guestPhone,
        guestAddress: bookingRoom.guestAddress || booking.guestAddress,
        idType: bookingRoom.idType || booking.idType,
        idNumber: bookingRoom.idNumber || booking.idNumber,
        idDocumentUrl: bookingRoom.idDocumentUrl || booking.idDocumentUrl,
        guestCount: bookingRoom.guestCount || booking.guestCount,
        roomRate,
        discountAmount,
        amountToPay,
        checkInAt: new Date(),
        expectedCheckOutAt: booking.checkOutAt,
        status: 'active',
        checkedInBy: req.user._id,
        bookingId: booking._id,
      });
      return stay;
    }));

    booking.status = 'checked_in';
    booking.checkInAt = new Date();
    booking.guests = guests.map((guest) => guest._id);
    await booking.save();

    res.json({ success: true, data: booking });
  } catch (err) {
    next(err);
  }
}

async function checkOut(req, res, next) {
  try {
    const booking = await Booking.findById(req.params.id);
    if (!booking) throw new ApiError(404, 'Booking not found');

    if (booking.status !== 'checked_in') {
      throw new ApiError(400, 'Only checked-in bookings can be checked out');
    }

    booking.status = 'completed';
    booking.checkOutAt = new Date();
    await booking.save();

    await Promise.all(booking.rooms.map(async (room) => {
      if (room.guestId) {
        await Guest.findByIdAndUpdate(room.guestId, { status: 'checked_out' });
      }
    }));

    res.json({ success: true, data: booking });
  } catch (err) {
    next(err);
  }
}

async function allocateRoom(req, res, next) {
  try {
    const booking = await Booking.findById(req.params.id);
    if (!booking) throw new ApiError(404, 'Booking not found');
    const bookingRoom = booking.rooms.id(req.params.bookingRoomId);
    if (!bookingRoom) throw new ApiError(404, 'Booking room not found');
    const room = await Room.findById(req.body.roomId);
    if (!room) throw new ApiError(404, 'Room not found');
    if (room.status !== 'available') throw new ApiError(400, `Room ${room.roomNumber} is ${room.status}; only approved available rooms can be allocated`);
    if (room.type !== bookingRoom.roomType) throw new ApiError(400, `Room type must be ${bookingRoom.roomType}`);
    if (booking.rooms.some((entry) => entry._id.toString() !== bookingRoom._id.toString() && entry.roomId?.toString() === room._id.toString() && entry.status !== 'cancelled')) {
      throw new ApiError(409, `Room ${room.roomNumber} is already assigned to another room request in this booking`);
    }

    const available = await findAvailableRooms(booking.checkInAt, booking.checkOutAt, bookingRoom.roomType, booking._id);
    if (!available.some((candidate) => candidate._id.toString() === room._id.toString())) throw new ApiError(409, `Room ${room.roomNumber} is not available for these dates`);

    const nightsAlloc = Math.max(1, Math.ceil((booking.checkOutAt - booking.checkInAt) / 86400000));
    bookingRoom.roomId = room._id;
    bookingRoom.status = 'allocated';
    bookingRoom.ratePerNight = room.ratePerNight;
    bookingRoom.discountAmount = Math.min(bookingRoom.discountAmount || 0, room.ratePerNight * nightsAlloc);
    bookingRoom.amountToPay = Math.max(0, room.ratePerNight * nightsAlloc - bookingRoom.discountAmount);
    const activeRooms = booking.rooms.filter((entry) => entry.status !== 'cancelled');
    if (activeRooms.every((entry) => entry.roomId)) {
      booking.grossAmount = activeRooms.reduce((sum, entry) => sum + (entry.ratePerNight || 0) * nightsAlloc, 0);
      const roomDiscSum = activeRooms.reduce((sum, entry) => sum + (entry.discountAmount || 0), 0);
      if (roomDiscSum > 0) booking.discountAmount = Math.min(roomDiscSum, booking.grossAmount);
      booking.amountToPay = Math.max(0, booking.grossAmount - (booking.discountAmount || 0));
      booking.paymentStatus = booking.advanceAmount >= booking.amountToPay && booking.amountToPay > 0 ? 'paid' : (booking.advanceAmount > 0 ? 'partial' : 'not_paid');
    }
    if (activeRooms.length > 0 && activeRooms.every((entry) => entry.status === 'checked_in')) {
      booking.status = 'checked_in';
    } else if (activeRooms.length > 0 && activeRooms.every((entry) => entry.roomId)) {
      booking.status = 'confirmed';
    } else {
      booking.status = 'tentative';
    }
    await booking.save();
    await logAudit({ actor: req.user, action: 'ALLOCATE_BOOKING_ROOM', entityType: 'Booking', entityId: booking._id, summary: `${req.user.name} allocated Room ${room.roomNumber} to ${booking.bookingNumber}`, metadata: { roomNumber: room.roomNumber }, ipAddress: req.ip });
    res.json({ success: true, data: booking });
  } catch (err) { next(err); }
}

async function cancelBooking(req, res, next) {
  try {
    const booking = await Booking.findById(req.params.id);
    if (!booking) throw new ApiError(404, 'Booking not found');
    if (booking.status === 'checked_in') throw new ApiError(400, 'Checked-in booking cannot be cancelled');
    booking.status = 'cancelled';
    booking.cancelledAt = new Date();
    booking.cancelledBy = req.user._id;
    for (const room of booking.rooms) room.status = 'cancelled';
    await booking.save();
    await logAudit({ actor: req.user, action: 'CANCEL_BOOKING', entityType: 'Booking', entityId: booking._id, summary: `${req.user.name} cancelled ${booking.bookingNumber}`, metadata: req.body, ipAddress: req.ip });
    res.json({ success: true, data: booking });
  } catch (err) { next(err); }
}

/**
 * Cancel / mark no-show for an individual room that has not checked in yet.
 * Frees up the allocated physical room and adjusts booking room charges.
 */
async function cancelBookingRoom(req, res, next) {
  try {
    const booking = await Booking.findById(req.params.id);
    if (!booking) throw new ApiError(404, 'Booking not found');
    const bookingRoom = booking.rooms.id(req.params.bookingRoomId);
    if (!bookingRoom) throw new ApiError(404, 'Booking room not found');
    if (bookingRoom.status === 'checked_in') {
      throw new ApiError(400, 'Cannot cancel a room that has already checked in. Check out from Rooms instead.');
    }
    if (bookingRoom.status === 'cancelled') {
      return res.json({ success: true, data: booking });
    }

    const cancelledRoomType = bookingRoom.roomType;
    bookingRoom.roomId = null;
    bookingRoom.status = 'cancelled';

    const activeRooms = booking.rooms.filter((r) => r.status !== 'cancelled');
    const nights = Math.max(1, Math.ceil((booking.checkOutAt - booking.checkInAt) / 86400000));
    if (activeRooms.length === 0) {
      booking.grossAmount = 0;
      booking.discountAmount = 0;
      booking.amountToPay = 0;
      booking.status = 'cancelled';
      booking.cancelledAt = new Date();
      booking.cancelledBy = req.user._id;
    } else {
      const activeRatesKnown = activeRooms.every((r) => Number(r.ratePerNight) > 0);
      if (activeRatesKnown) {
        booking.grossAmount = activeRooms.reduce((sum, r) => sum + (r.ratePerNight || 0) * nights, 0);
      } else if (Number(bookingRoom.ratePerNight) > 0 && booking.grossAmount > 0) {
        booking.grossAmount = Math.max(0, booking.grossAmount - bookingRoom.ratePerNight * nights);
      }
      const roomDiscSum = activeRooms.reduce((sum, r) => sum + (r.discountAmount || 0), 0);
      if (booking.rooms.some((r) => (r.discountAmount || 0) > 0)) {
        booking.discountAmount = Math.min(roomDiscSum, booking.grossAmount || 0);
      } else {
        booking.discountAmount = Math.min(booking.discountAmount || 0, booking.grossAmount || 0);
      }
      booking.amountToPay = Math.max(0, (booking.grossAmount || 0) - booking.discountAmount);

      if (!booking.rooms.some((r) => (r.discountAmount || 0) > 0) && activeRooms.length > 0) {
        const checkedInStays = await Stay.find({ bookingId: booking._id, status: 'active' });
        const perStayDiscount = booking.discountAmount / Math.max(1, activeRooms.length);
        for (const activeStay of checkedInStays) {
          const stayGross = Math.max(0, (activeStay.amountToPay || 0) + (activeStay.discountAmount || 0));
          activeStay.discountAmount = Math.min(perStayDiscount, stayGross);
          activeStay.amountToPay = Math.max(0, stayGross - activeStay.discountAmount);
          await activeStay.save();
        }
      }

      if (activeRooms.every((r) => r.status === 'checked_in')) {
        booking.status = 'checked_in';
      } else if (activeRooms.every((r) => r.roomId)) {
        booking.status = 'confirmed';
      } else {
        booking.status = 'tentative';
      }
    }

    const relatedPayments = await Payment.find({ bookingId: booking._id }).select('amount direction');
    const netPaid = relatedPayments.reduce((sum, p) => sum + (p.direction === 'refund' ? -p.amount : p.amount), 0);
    booking.advanceAmount = Math.max(0, netPaid);
    booking.paymentStatus =
      netPaid <= 0
        ? 'not_paid'
        : booking.amountToPay > 0 && netPaid >= booking.amountToPay
          ? 'paid'
          : booking.amountToPay === 0 && netPaid > 0
            ? 'paid'
            : 'partial';

    booking.updatedBy = req.user._id;
    await booking.save();

    await logAudit({
      actor: req.user,
      action: 'CANCEL_BOOKING_ROOM',
      entityType: 'Booking',
      entityId: booking._id,
      summary: `${req.user.name} cancelled / marked no-show on ${cancelledRoomType} in ${booking.bookingNumber}`,
      ipAddress: req.ip,
    });

    res.json({ success: true, data: booking });
  } catch (err) {
    next(err);
  }
}

async function updateRoomGuests(req, res, next) {
  try {
    const booking = await Booking.findById(req.params.id);
    if (!booking) throw new ApiError(404, 'Booking not found');
    if (booking.status === 'cancelled') {
      throw new ApiError(400, 'Cancelled bookings cannot be edited');
    }
    const bookingRoom = booking.rooms.id(req.params.bookingRoomId);
    if (!bookingRoom) throw new ApiError(404, 'Booking room not found');

    const cleanedGuests = req.body.guests.map((g) => ({
      name: g.name.trim(),
      phone: (g.phone || '').trim(),
      address: (g.address || '').trim(),
      idType: g.idType || '',
      idNumber: (g.idNumber || '').trim(),
      idDocumentUrl: (g.idDocumentUrl || '').trim(),
    }));
    const lead = cleanedGuests[0];
    bookingRoom.guests = cleanedGuests;
    bookingRoom.guestName = lead.name;
    bookingRoom.guestPhone = lead.phone || bookingRoom.guestPhone || booking.guestPhone;
    bookingRoom.guestAddress = lead.address || bookingRoom.guestAddress || booking.guestAddress;
    bookingRoom.idType = lead.idType || bookingRoom.idType;
    bookingRoom.idNumber = lead.idNumber || bookingRoom.idNumber;
    bookingRoom.idDocumentUrl = lead.idDocumentUrl || bookingRoom.idDocumentUrl;
    bookingRoom.guestCount = cleanedGuests.length;

    // Update total booking guestCount across active rooms
    booking.guestCount = Math.max(
      1,
      booking.rooms
        .filter((r) => r.status !== 'cancelled')
        .reduce((sum, r) => sum + (r.guests?.length || r.guestCount || 1), 0)
    );

    if (bookingRoom.stayId) {
      const occupants = await Promise.all(
        cleanedGuests.map(async (input) => {
          let guest = input.phone
            ? await Guest.findOne({
              phone: input.phone,
              name: new RegExp(`^${escapeRegex(input.name)}$`, 'i'),
            })
            : null;
          if (!guest) {
            guest = await Guest.create({ ...input, createdBy: req.user._id });
          } else {
            guest.name = input.name;
            guest.address = input.address || guest.address;
            guest.idType = input.idType || guest.idType;
            guest.idNumber = input.idNumber || guest.idNumber;
            guest.idDocumentUrl = input.idDocumentUrl || guest.idDocumentUrl;
            await guest.save();
          }
          return {
            guestId: guest._id,
            name: input.name,
            phone: input.phone,
            address: input.address,
            idType: input.idType,
            idNumber: input.idNumber,
            idDocumentUrl: input.idDocumentUrl,
          };
        })
      );
      await Stay.findByIdAndUpdate(bookingRoom.stayId, {
        guests: occupants,
        guestId: occupants[0].guestId,
        guestName: occupants[0].name,
        guestPhone: occupants[0].phone,
        guestAddress: occupants[0].address,
        idType: occupants[0].idType,
        idNumber: occupants[0].idNumber,
        idDocumentUrl: occupants[0].idDocumentUrl,
        guestCount: occupants.length,
      });
      bookingRoom.guestIds = occupants.map((o) => o.guestId);
    }

    booking.updatedBy = req.user._id;
    await booking.save();

    const populated = await Booking.findById(booking._id)
      .populate('vendorId', 'name code type phone email')
      .populate('rooms.roomId', 'roomNumber floor type status ratePerNight')
      .populate('rooms.stayId')
      .populate('createdBy cancelledBy updatedBy', 'name employeeCode');

    await logAudit({
      actor: req.user,
      action: 'UPDATE_BOOKING_GUESTS',
      entityType: 'Booking',
      entityId: booking._id,
      summary: `${req.user.name} updated guest & ID details for ${bookingRoom.roomType} in ${booking.bookingNumber}`,
      ipAddress: req.ip,
    });

    res.json({ success: true, data: populated });
  } catch (err) {
    next(err);
  }
}

async function checkInBookingRoom(req, res, next) {
  try {
    const booking = await Booking.findById(req.params.id);
    if (!booking) throw new ApiError(404, 'Booking not found');
    const bookingRoom = booking.rooms.id(req.params.bookingRoomId);
    if (!bookingRoom) throw new ApiError(404, 'Booking room not found');
    if (!bookingRoom.roomId) throw new ApiError(400, 'Allocate a room before check-in');
    if (booking.status === 'cancelled' || booking.status === 'no_show') throw new ApiError(400, 'Cancelled or no-show bookings cannot check in');

    const room = await Room.findById(bookingRoom.roomId);
    if (!room) throw new ApiError(404, 'Room not found');
    if (bookingRoom.status === 'checked_in') {
      return res.status(200).json({ success: true, data: { booking, stay: bookingRoom.stayId, room } });
    }

    // Recover cleanly if a previous partial attempt created the active Stay for this exact booking + room
    if (room.status === 'occupied' && room.currentStayId) {
      const existingStay = await Stay.findOne({
        _id: room.currentStayId,
        bookingId: booking._id,
        status: 'active',
      });
      if (existingStay) {
        bookingRoom.status = 'checked_in';
        bookingRoom.stayId = existingStay._id;
        bookingRoom.guestIds = (existingStay.guests || []).map((g) => g.guestId).filter(Boolean);
        if (booking.rooms.every((entry) => entry.status === 'checked_in' || entry.status === 'cancelled')) {
          booking.status = 'checked_in';
        }
        await booking.save();
        return res.status(201).json({ success: true, data: { booking, stay: existingStay, room } });
      }
    }

    if (room.status !== 'available') {
      throw new ApiError(400, `Room ${room.roomNumber} is currently ${room.status}`);
    }

    // Validate optional payment BEFORE mutating Room or creating Stay
    if (Number(req.body.amountReceived) > 0) {
      const existingPayments = await Payment.find({ bookingId: booking._id }).select('amount direction');
      const previouslyPaid = existingPayments.reduce((sum, payment) => sum + (payment.direction === 'refund' ? -payment.amount : payment.amount), 0);
      const totalDuePre = Math.max(0, (booking.grossAmount || booking.rooms.reduce((sum, entry) => sum + (entry.ratePerNight || 0) * Math.max(1, Math.ceil((booking.checkOutAt - booking.checkInAt) / 86400000)), 0)) - (booking.discountAmount || 0));
      if (previouslyPaid + Number(req.body.amountReceived) > totalDuePre) {
        throw new ApiError(400, `Payment exceeds the remaining balance of ₹${Math.max(0, totalDuePre - previouslyPaid)}`);
      }
    }

    if (Array.isArray(req.body.guests) && req.body.guests.length > 0) {
      const cleaned = req.body.guests.map((g) => ({
        name: g.name.trim(),
        phone: (g.phone || '').trim(),
        address: (g.address || '').trim(),
        idType: g.idType || '',
        idNumber: (g.idNumber || '').trim(),
        idDocumentUrl: (g.idDocumentUrl || '').trim(),
      }));
      bookingRoom.guests = cleaned;
      bookingRoom.guestName = cleaned[0].name;
      bookingRoom.guestPhone = cleaned[0].phone || bookingRoom.guestPhone || booking.guestPhone;
      bookingRoom.guestAddress = cleaned[0].address || bookingRoom.guestAddress || booking.guestAddress;
      bookingRoom.idType = cleaned[0].idType || bookingRoom.idType;
      bookingRoom.idNumber = cleaned[0].idNumber || bookingRoom.idNumber;
      bookingRoom.idDocumentUrl = cleaned[0].idDocumentUrl || bookingRoom.idDocumentUrl;
      bookingRoom.guestCount = cleaned.length;
    }

    const guestName = bookingRoom.guestName || booking.guestName;
    const guestPhone = bookingRoom.guestPhone || booking.guestPhone;
    const guestInputs = bookingRoom.guests?.length ? bookingRoom.guests : [{
      name: guestName, phone: guestPhone, address: bookingRoom.guestAddress || booking.guestAddress,
      idType: bookingRoom.idType || booking.idType, idNumber: bookingRoom.idNumber || booking.idNumber,
      idDocumentUrl: bookingRoom.idDocumentUrl || booking.idDocumentUrl,
    }];
    const occupants = await Promise.all(guestInputs.map(async (rawInput) => {
      const input = typeof rawInput?.toObject === 'function' ? rawInput.toObject() : rawInput;
      const cleanName = (input.name || guestName || 'Guest').trim();
      const cleanPhone = (input.phone || '').trim();
      const cleanAddress = (input.address || '').trim();
      const cleanIdType = input.idType || '';
      const cleanIdNumber = (input.idNumber || '').trim();
      const cleanIdDoc = (input.idDocumentUrl || '').trim();

      let guest = cleanPhone
        ? await Guest.findOne({
          phone: cleanPhone,
          name: new RegExp(`^${escapeRegex(cleanName)}$`, 'i'),
        })
        : null;
      if (!guest) {
        guest = await Guest.create({
          name: cleanName,
          phone: cleanPhone,
          address: cleanAddress,
          idType: cleanIdType,
          idNumber: cleanIdNumber,
          idDocumentUrl: cleanIdDoc,
          createdBy: req.user._id,
        });
      } else {
        guest.name = cleanName;
        guest.address = cleanAddress || guest.address;
        guest.idType = cleanIdType || guest.idType;
        guest.idNumber = cleanIdNumber || guest.idNumber;
        guest.idDocumentUrl = cleanIdDoc || guest.idDocumentUrl;
        await guest.save();
      }
      return {
        guestId: guest._id,
        name: cleanName,
        phone: cleanPhone,
        address: cleanAddress,
        idType: cleanIdType,
        idNumber: cleanIdNumber,
        idDocumentUrl: cleanIdDoc,
      };
    }));
    const guest = await Guest.findById(occupants[0].guestId);

    const nights = Math.max(1, Math.ceil((booking.checkOutAt - booking.checkInAt) / 86400000));
    const roomRate = room.ratePerNight;
    const activeRoomsCount = Math.max(1, booking.rooms.filter((r) => r.status !== 'cancelled').length);
    const discountAmount = (bookingRoom.discountAmount || 0) > 0
      ? bookingRoom.discountAmount
      : Math.min((booking.discountAmount || 0) / activeRoomsCount, roomRate * nights);
    const amountToPay = Math.max(0, roomRate * nights - discountAmount);
    const stay = await Stay.create({ roomId: room._id, guestId: guest._id, guests: occupants, guestName, guestPhone, guestAddress: bookingRoom.guestAddress || booking.guestAddress, idType: bookingRoom.idType || booking.idType, idNumber: bookingRoom.idNumber || booking.idNumber, idDocumentUrl: bookingRoom.idDocumentUrl || booking.idDocumentUrl, guestCount: bookingRoom.guestCount || booking.guestCount, roomRate, discountAmount, amountToPay, checkInAt: new Date(), expectedCheckOutAt: booking.checkOutAt, status: 'active', checkedInBy: req.user._id, bookingId: booking._id });

    room.status = 'occupied';
    room.currentStayId = stay._id;
    await room.save();
    if (Number(req.body.amountReceived) > 0) {
      await Payment.create({
        receiptNumber: `RCPT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        bookingId: booking._id, stayId: stay._id, payerName: guestName, payerPhone: guestPhone,
        type: 'room_charge', direction: 'received', amount: Number(req.body.amountReceived),
        paymentMethod: req.body.paymentMethod || 'cash', referenceNumber: req.body.paymentReference || '',
        receivedBy: req.user._id,
      });
    }
    bookingRoom.status = 'checked_in';
    bookingRoom.stayId = stay._id;
    bookingRoom.guestIds = occupants.map((occupant) => occupant.guestId);
    if (booking.rooms.every((entry) => entry.status === 'checked_in' || entry.status === 'cancelled')) booking.status = 'checked_in';
    await booking.save();

    const relatedPayments = await Payment.find({ bookingId: booking._id }).select('amount direction');
    const netPaid = relatedPayments.reduce((sum, payment) => sum + (payment.direction === 'refund' ? -payment.amount : payment.amount), 0);
    const totalDue = Math.max(0, (booking.grossAmount || booking.rooms.reduce((sum, entry) => sum + (entry.ratePerNight || 0) * Math.max(1, Math.ceil((booking.checkOutAt - booking.checkInAt) / 86400000)), 0)) - (booking.discountAmount || 0));
    booking.advanceAmount = Math.max(0, netPaid);
    booking.paymentStatus = netPaid <= 0 ? 'not_paid' : (netPaid >= totalDue ? 'paid' : 'partial');
    await booking.save();

    await logAudit({ actor: req.user, action: 'BOOKING_CHECK_IN', entityType: 'Stay', entityId: stay._id, summary: `${req.user.name} checked in ${guestName} to Room ${room.roomNumber}`, metadata: { bookingId: booking._id, roomNumber: room.roomNumber }, ipAddress: req.ip });
    res.status(201).json({ success: true, data: { booking, stay, room } });
  } catch (err) { next(err); }
}

module.exports = {
  roomRequestSchema,
  createBookingSchema,
  updateBookingSchema,
  updateRoomGuestsSchema,
  checkInBookingRoomSchema,
  getAvailability,
  listBookings,
  getBooking,
  createBooking,
  updateBooking,
  updateRoomGuests,
  allocateRoom,
  cancelBooking,
  cancelBookingRoom,
  checkInBookingRoom,
  checkIn,
  checkOut,
};
