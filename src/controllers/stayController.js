const { z } = require('zod');
const Room = require('../models/Room');
const Stay = require('../models/Stay');
const HousekeepingTask = require('../models/HousekeepingTask');
const Setting = require('../models/Setting');
const ApiError = require('../utils/ApiError');
const { logAudit } = require('../services/auditService');
const { createNotification } = require('../services/notificationService');
const Guest = require('../models/Guest');
const Payment = require('../models/Payment');
const Booking = require('../models/Booking');
const crypto = require('crypto');
const { getStayFolioDetails } = require('../services/stayBillingService');

const checkInSchema = z.object({
  roomId: z.string().min(1, 'Room is required'),
  guestName: z.string().trim().min(2, 'Guest name is required'),
  guestPhone: z.string().trim().optional().default(''),
  guestCount: z.coerce.number().int().min(1).max(10).optional().default(1),
  expectedCheckOutAt: z.string().optional(),
  guestAddress: z.string().trim().optional().default(''),
  idType: z.enum(['aadhar', 'pan', 'passport', 'driving_license', 'voter_id', '']).optional().default(''),
  idNumber: z.string().trim().optional().default(''),
  idDocumentUrl: z.string().trim().optional().default(''),
  roomRate: z.coerce.number().min(0).optional(),
  discountAmount: z.coerce.number().min(0).optional().default(0),
  amountToPay: z.coerce.number().min(0).optional(),
  amountReceived: z.coerce.number().min(0).optional().default(0),
  paymentMethod: z.enum(['cash', 'upi', 'card', 'bank_transfer', 'online', 'other']).optional().default('cash'),
  paymentReference: z.string().trim().optional().default(''),
  guests: z.array(z.object({
    name: z.string().trim().min(2), phone: z.string().trim().optional().default(''),
    address: z.string().trim().optional().default(''),
    idType: z.enum(['aadhar', 'pan', 'passport', 'driving_license', 'voter_id', 'other', '']).optional().default(''),
    idNumber: z.string().trim().optional().default(''), idDocumentUrl: z.string().trim().optional().default(''),
  })).max(9).optional().default([]),
});

/**
 * Compute default expected checkout time (next occurrence of hotel's configured defaultCheckOutTime, e.g. 11:00 AM).
 */
async function computeDefaultCheckOutDate() {
  const config = await Setting.getConfig();
  const [hh, mm] = (config.defaultCheckOutTime || '11:00').split(':').map(Number);
  const now = new Date();
  const target = new Date(now);
  target.setDate(target.getDate() + 1);
  target.setHours(hh, mm, 0, 0);
  return target;
}

/**
 * Core checkout transition used by both manual reception check-out and automated 11:00 AM cron.
 */
async function performCheckOut({
  stayId,
  actor = null,
  checkOutType = 'manual',
  ipAddress = '',
  paymentAmount = 0,
  paymentMethod = 'cash',
  paymentReference = '',
  paymentNotes = '',
}) {
  const stay = await Stay.findById(stayId);
  if (!stay || stay.status !== 'active') {
    throw new ApiError(400, 'Active stay not found');
  }

  const room = await Room.findById(stay.roomId);
  if (!room) {
    throw new ApiError(404, 'Room not found');
  }

  let settlementPayment = null;
  const parsedPayment = Number(paymentAmount || 0);
  if (Number.isFinite(parsedPayment) && parsedPayment > 0 && actor) {
    settlementPayment = await Payment.create({
      receiptNumber: `RCPT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto
        .randomBytes(3)
        .toString('hex')
        .toUpperCase()}`,
      bookingId: stay.bookingId || null,
      stayId: stay._id,
      payerName: stay.guestName,
      payerPhone: stay.guestPhone || '',
      type: 'final_settlement',
      direction: 'received',
      amount: parsedPayment,
      paymentMethod: paymentMethod || 'cash',
      referenceNumber: paymentReference || '',
      notes: paymentNotes || `Check-out settlement for Room ${room.roomNumber}`,
      receivedBy: actor._id,
    });

    if (stay.bookingId) {
      const booking = await Booking.findById(stay.bookingId);
      if (booking) {
        const siblingStays = await Stay.find({ bookingId: booking._id }).select('_id additionalCharges');
        const stayIds = siblingStays.map((s) => s._id);
        const relatedPayments = await Payment.find({
          $or: [{ bookingId: booking._id }, { stayId: { $in: stayIds } }],
        }).select('amount direction');
        const netPaid = relatedPayments.reduce(
          (sum, entry) => sum + (entry.direction === 'refund' ? -entry.amount : entry.amount),
          0
        );
        const nights = Math.max(1, Math.ceil((booking.checkOutAt - booking.checkInAt) / 86400000));
        const roomTotal =
          booking.grossAmount ||
          booking.rooms.reduce((sum, r) => sum + (r.ratePerNight || 0) * nights, 0);
        const extrasTotal = siblingStays.reduce(
          (sum, s) =>
            sum + (s.additionalCharges || []).reduce((eSum, c) => eSum + (c.amount || 0), 0),
          0
        );
        const totalDue = Math.max(0, roomTotal - (booking.discountAmount || 0)) + extrasTotal;
        booking.advanceAmount = Math.max(0, netPaid);
        booking.paymentStatus =
          netPaid <= 0 ? 'not_paid' : totalDue > 0 && netPaid >= totalDue ? 'paid' : 'partial';
        await booking.save();
      }
    }
  }

  stay.status = 'checked_out';
  stay.actualCheckOutAt = new Date();
  stay.checkOutType = checkOutType;
  stay.checkedOutBy = actor?._id || null;
  await stay.save();

  // Create automatic housekeeping cleaning task
  const task = await HousekeepingTask.create({
    roomId: room._id,
    stayId: stay._id,
    status: 'pending',
    submissionCycle: 1,
  });

  room.status = 'cleaning';
  room.currentStayId = null;
  room.currentTaskId = task._id;
  await room.save();

  await logAudit({
    actor,
    action: checkOutType === 'auto' ? 'AUTO_CHECKOUT' : 'MANUAL_CHECKOUT',
    entityType: 'Stay',
    entityId: stay._id,
    summary: `${checkOutType === 'auto' ? 'Auto checkout' : actor?.name + ' checked out'} Room ${room.roomNumber} (${stay.guestName}) -> Cleaning task created`,
    metadata: { roomNumber: room.roomNumber, taskId: task._id },
    ipAddress,
  });

  await createNotification({
    targetRole: 'housekeeping',
    type: checkOutType === 'auto' ? 'auto_checkout' : 'cleaning_task_created',
    title: `Room ${room.roomNumber} needs cleaning`,
    message: `Guest checked out (${checkOutType}). Please clean Room ${room.roomNumber} and upload 5 verification photos.`,
    entityType: 'HousekeepingTask',
    entityId: task._id,
  });

  return { stay, room, task, payment: settlementPayment };
}

async function checkIn(req, res, next) {
  try {
    const { roomId, guestName, guestPhone, guestAddress, idType, idNumber, idDocumentUrl, guestCount, expectedCheckOutAt, discountAmount } = req.body;

    const room = await Room.findById(roomId);
    if (!room) {
      throw new ApiError(404, 'Room not found');
    }
    if (room.status !== 'available') {
      throw new ApiError(400, `Room ${room.roomNumber} is currently ${room.status} and cannot be checked in`);
    }

    const expectedOut = expectedCheckOutAt
      ? new Date(expectedCheckOutAt)
      : await computeDefaultCheckOutDate();

    let guest = null;
    if (guestPhone) guest = await Guest.findOne({ phone: guestPhone });
    if (!guest) {
      guest = await Guest.create({
        name: guestName,
        phone: guestPhone,
        address: guestAddress,
        idType,
        idNumber,
        idDocumentUrl,
        createdBy: req.user._id,
      });
    } else {
      guest.name = guestName;
      guest.address = guestAddress || guest.address;
      guest.idType = idType || guest.idType;
      guest.idNumber = idNumber || guest.idNumber;
      guest.idDocumentUrl = idDocumentUrl || guest.idDocumentUrl;
      await guest.save();
    }

    const occupants = [{ guestId: guest._id, name: guestName, phone: guestPhone, address: guestAddress, idType, idNumber, idDocumentUrl }];
    for (const input of req.body.guests || []) {
      let occupantGuest = input.phone ? await Guest.findOne({ phone: input.phone }) : null;
      if (!occupantGuest) occupantGuest = await Guest.create({ ...input, createdBy: req.user._id });
      else {
        occupantGuest.name = input.name;
        occupantGuest.address = input.address || occupantGuest.address;
        occupantGuest.idType = input.idType || occupantGuest.idType;
        occupantGuest.idNumber = input.idNumber || occupantGuest.idNumber;
        occupantGuest.idDocumentUrl = input.idDocumentUrl || occupantGuest.idDocumentUrl;
        await occupantGuest.save();
      }
      occupants.push({ guestId: occupantGuest._id, ...input });
    }

    const roomRate = req.body.roomRate || room.ratePerNight;
    const amountToPay = req.body.amountToPay ?? Math.max(0, roomRate - (discountAmount || 0));
    const stay = await Stay.create({
      roomId: room._id,
      guestId: guest._id,
      guests: occupants,
      guestName,
      guestPhone,
      guestAddress,
      idType,
      idNumber,
      idDocumentUrl,
      guestCount,
      roomRate,
      discountAmount,
      amountToPay,
      checkInAt: new Date(),
      expectedCheckOutAt: expectedOut,
      status: 'active',
      checkedInBy: req.user._id,
    });

    room.status = 'occupied';
    room.currentStayId = stay._id;
    room.currentTaskId = null;
    await room.save();

    if (req.body.amountReceived > 0) {
      await Payment.create({
        receiptNumber: `RCPT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        stayId: stay._id,
        payerName: guestName,
        payerPhone: guestPhone,
        type: 'room_charge',
        direction: 'received',
        amount: req.body.amountReceived,
        paymentMethod: req.body.paymentMethod,
        referenceNumber: req.body.paymentReference,
        receivedBy: req.user._id,
      });
    }

    await logAudit({
      actor: req.user,
      action: 'CHECK_IN',
      entityType: 'Stay',
      entityId: stay._id,
      summary: `${req.user.name} checked in ${guestName} to Room ${room.roomNumber}`,
      metadata: { roomNumber: room.roomNumber, expectedCheckOutAt: expectedOut },
      ipAddress: req.ip,
    });

    res.status(201).json({ success: true, data: { stay, room } });
  } catch (err) {
    next(err);
  }
}

async function checkOut(req, res, next) {
  try {
    const { stayId } = req.params;
    const {
      paymentAmount = 0,
      paymentMethod = 'cash',
      paymentReference = '',
      paymentNotes = '',
    } = req.body || {};
    const result = await performCheckOut({
      stayId,
      actor: req.user,
      checkOutType: 'manual',
      ipAddress: req.ip,
      paymentAmount,
      paymentMethod,
      paymentReference,
      paymentNotes,
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

async function getStayFolio(req, res, next) {
  try {
    const folio = await getStayFolioDetails(req.params.stayId);
    res.json({ success: true, data: folio });
  } catch (err) {
    next(err);
  }
}

async function listActiveStays(req, res, next) {
  try {
    const stays = await Stay.find({ status: 'active' })
      .populate('roomId', 'roomNumber floor type ratePerNight status')
      .populate('checkedInBy', 'name employeeCode')
      .sort({ expectedCheckOutAt: 1 });
    res.json({ success: true, data: stays });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  checkInSchema,
  performCheckOut,
  checkIn,
  checkOut,
  getStayFolio,
  listActiveStays,
};
