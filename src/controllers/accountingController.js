const { z } = require('zod');
const crypto = require('crypto');
const Payment = require('../models/Payment');
const Booking = require('../models/Booking');
const Stay = require('../models/Stay');
const Vendor = require('../models/Vendor');
const Expense = require('../models/Expense');
const ApiError = require('../utils/ApiError');
const { logAudit } = require('../services/auditService');

const createPaymentSchema = z.object({
  bookingId: z.string().min(1).optional().nullable(),
  stayId: z.string().min(1).optional().nullable(),
  vendorId: z.string().min(1).optional().nullable(),
  payerName: z.string().trim().min(2, 'Payer name is required'),
  payerPhone: z.string().trim().optional().default(''),
  type: z.enum(['advance', 'room_charge', 'additional_charge', 'final_settlement', 'refund', 'other']).default('room_charge'),
  direction: z.enum(['received', 'refund']).default('received'),
  amount: z.coerce.number().positive('Amount must be greater than zero'),
  paymentMethod: z.enum(['cash', 'upi', 'card', 'bank_transfer', 'online', 'other']).default('cash'),
  referenceNumber: z.string().trim().optional().default(''),
  paidAt: z.string().datetime({ offset: true }).optional(),
  notes: z.string().trim().optional().default(''),
});

const createExpenseSchema = z.object({
  category: z.enum(['utilities', 'food_supplies', 'housekeeping', 'maintenance', 'salary', 'marketing', 'vendor_commission', 'water_bottle', 'transport', 'other']),
  description: z.string().trim().min(2, 'Expense description is required'),
  amount: z.coerce.number().positive('Expense amount must be greater than zero'),
  paymentMethod: z.enum(['cash', 'upi', 'card', 'bank_transfer', 'online', 'other']).default('cash'),
  referenceNumber: z.string().trim().optional().default(''),
  expenseDate: z.string().datetime({ offset: true }).optional(),
  vendorName: z.string().trim().optional().default(''),
  isRecurring: z.boolean().optional().default(false),
  notes: z.string().trim().optional().default(''),
});

function generateReceiptNumber() {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `RCPT-${date}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

async function listPayments(req, res, next) {
  try {
    const { bookingId, vendorId, type, method, direction, from, to, search } = req.query;
    const filter = {};
    if (bookingId) filter.bookingId = bookingId;
    if (vendorId) filter.vendorId = vendorId;
    if (type) filter.type = type;
    if (method) filter.paymentMethod = method;
    if (direction) filter.direction = direction;
    if (from || to) {
      filter.paidAt = {};
      if (from) filter.paidAt.$gte = new Date(`${from}T00:00:00.000Z`);
      if (to) filter.paidAt.$lte = new Date(`${to}T23:59:59.999Z`);
    }
    if (search) {
      filter.$or = [
        { receiptNumber: new RegExp(search.trim(), 'i') },
        { payerName: new RegExp(search.trim(), 'i') },
        { payerPhone: new RegExp(search.trim(), 'i') },
        { referenceNumber: new RegExp(search.trim(), 'i') },
      ];
    }

    const payments = await Payment.find(filter)
      .populate('bookingId', 'bookingNumber guestName status checkInAt checkOutAt advanceAmount')
      .populate('stayId', 'guestName roomId')
      .populate('vendorId', 'name code')
      .populate('receivedBy', 'name employeeCode')
      .sort({ paidAt: -1, createdAt: -1 });

    const summary = payments.reduce((result, payment) => {
      if (payment.direction === 'refund') result.refunds += payment.amount;
      else result.received += payment.amount;
      result.net = result.received - result.refunds;
      return result;
    }, { received: 0, refunds: 0, net: 0 });

    res.json({ success: true, data: { payments, summary } });
  } catch (err) {
    next(err);
  }
}

async function createPayment(req, res, next) {
  try {
    if (!req.body.bookingId && !req.body.stayId && !req.body.vendorId) {
      throw new ApiError(400, 'Link the payment to a booking, stay, or vendor');
    }

    if (req.body.bookingId) {
      const booking = await Booking.findById(req.body.bookingId);
      if (!booking) throw new ApiError(404, 'Booking not found');
    }
    let linkedBookingId = req.body.bookingId || null;
    if (req.body.stayId) {
      const stay = await Stay.findById(req.body.stayId);
      if (!stay) throw new ApiError(404, 'Stay not found');
      linkedBookingId = linkedBookingId || stay.bookingId || null;
    }
    if (req.body.vendorId) {
      const vendor = await Vendor.findById(req.body.vendorId);
      if (!vendor) throw new ApiError(404, 'Vendor not found');
    }

    const payment = await Payment.create({
      ...req.body,
      bookingId: linkedBookingId,
      receiptNumber: generateReceiptNumber(),
      paidAt: req.body.paidAt ? new Date(req.body.paidAt) : new Date(),
      receivedBy: req.user._id,
    });

    if (linkedBookingId) {
      const booking = await Booking.findById(linkedBookingId);
      const stays = await Stay.find({ bookingId: booking._id }).select('_id additionalCharges');
      const relatedPayments = await Payment.find({ $or: [{ bookingId: booking._id }, { stayId: { $in: stays.map((stay) => stay._id) } }] }).select('amount direction');
      const netPaid = relatedPayments.reduce((sum, entry) => sum + (entry.direction === 'refund' ? -entry.amount : entry.amount), 0);
      const nights = Math.max(1, Math.ceil((booking.checkOutAt - booking.checkInAt) / 86400000));
      const roomTotal = booking.grossAmount || booking.rooms.reduce((sum, room) => sum + (room.ratePerNight || 0) * nights, 0);
      const extrasTotal = stays.reduce((sum, stay) => sum + (stay.additionalCharges || []).reduce((eSum, item) => eSum + Number(item.amount || 0), 0), 0);
      const totalDue = Math.max(0, roomTotal - (booking.discountAmount || 0)) + extrasTotal;
      booking.advanceAmount = Math.max(0, netPaid);
      booking.paymentStatus = netPaid <= 0 ? 'not_paid' : (totalDue > 0 && netPaid >= totalDue ? 'paid' : 'partial');
      await booking.save();
    }

    await logAudit({
      actor: req.user,
      action: req.body.direction === 'refund' ? 'REFUND_PAYMENT' : 'RECORD_PAYMENT',
      entityType: 'Payment',
      entityId: payment._id,
      summary: `${req.user.name} ${req.body.direction === 'refund' ? 'recorded refund' : 'recorded payment'} ₹${payment.amount} for ${payment.payerName}`,
      metadata: { receiptNumber: payment.receiptNumber, method: payment.paymentMethod, bookingId: req.body.bookingId || null },
      ipAddress: req.ip,
    });

    res.status(201).json({ success: true, data: payment });
  } catch (err) {
    next(err);
  }
}

async function getBookingAccounts(req, res, next) {
  try {
    const booking = await Booking.findById(req.params.bookingId)
      .populate('vendorId', 'name code')
      .populate('rooms.roomId', 'roomNumber floor type ratePerNight');
    if (!booking) throw new ApiError(404, 'Booking not found');

    const stays = await Stay.find({ bookingId: booking._id }).populate('roomId', 'roomNumber floor type');
    const stayIds = stays.map((stay) => stay._id);
    const payments = await Payment.find({ $or: [{ bookingId: booking._id }, { stayId: { $in: stayIds } }] })
      .populate('receivedBy', 'name employeeCode')
      .sort({ paidAt: -1 });

    const received = payments
      .filter((payment) => payment.direction === 'received')
      .reduce((sum, payment) => sum + payment.amount, 0);
    const refunded = payments
      .filter((payment) => payment.direction === 'refund')
      .reduce((sum, payment) => sum + payment.amount, 0);
    const paidAmount = received - refunded;

    const nights = Math.max(1, Math.ceil((booking.checkOutAt - booking.checkInAt) / 86400000));
    const activeRooms = booking.rooms.filter((room) => room.status !== 'cancelled');
    const calculatedRoomCharges = activeRooms.reduce((sum, room) => {
      const roomRate = room.ratePerNight || (room.roomId && room.roomId.ratePerNight) || 0;
      return sum + roomRate * nights;
    }, 0);
    const roomCharges = booking.grossAmount || calculatedRoomCharges;
    const additionalCharges = stays.flatMap((stay) => (stay.additionalCharges || []).map((charge) => ({
      ...charge.toObject(), stayId: stay._id, roomNumber: stay.roomId?.roomNumber || '',
    })));
    const additionalTotal = additionalCharges.reduce((sum, charge) => sum + charge.amount, 0);
    const totalCharges = Math.max(roomCharges - (booking.discountAmount || 0), 0) + additionalTotal;

    res.json({
      success: true,
      data: {
        booking,
        stays,
        additionalCharges,
        payments,
        summary: {
          roomCharges: Math.max(roomCharges - (booking.discountAmount || 0), 0),
          discount: booking.discountAmount || 0,
          additionalCharges: additionalTotal,
          totalCharges,
          paidAmount,
          balanceDue: Math.max(0, totalCharges - paidAmount),
          refundableAmount: Math.max(0, paidAmount - totalCharges),
          received,
          refunded,
          nights,
        },
      },
    });
  } catch (err) {
    next(err);
  }
}

async function addStayCharge(req, res, next) {
  try {
    const { stayId, description, amount } = req.body;
    if (!description?.trim() || !Number.isFinite(Number(amount)) || Number(amount) <= 0) {
      throw new ApiError(400, 'Description and a positive amount are required');
    }
    const stay = await Stay.findById(stayId);
    if (!stay) throw new ApiError(404, 'Stay not found');
    stay.additionalCharges.push({ description: description.trim(), amount: Number(amount), addedBy: req.user._id });
    await stay.save();
    await logAudit({ actor: req.user, action: 'ADD_GUEST_CHARGE', entityType: 'Stay', entityId: stay._id, summary: `${req.user.name} added guest charge ₹${amount} for ${description.trim()}`, metadata: { bookingId: stay.bookingId, roomId: stay.roomId }, ipAddress: req.ip });
    res.status(201).json({ success: true, data: stay.additionalCharges[stay.additionalCharges.length - 1] });
  } catch (err) { next(err); }
}

async function removeStayCharge(req, res, next) {
  try {
    const { stayId, chargeId } = req.params;
    const stay = await Stay.findById(stayId);
    if (!stay) throw new ApiError(404, 'Stay not found');
    if (stay.status !== 'active') throw new ApiError(400, 'Cannot modify charges on a checked-out stay');
    const charge = stay.additionalCharges.id(chargeId);
    if (!charge) throw new ApiError(404, 'Charge item not found');
    const removedSummary = `${charge.description} (₹${charge.amount})`;
    charge.deleteOne();
    await stay.save();
    await logAudit({
      actor: req.user,
      action: 'REMOVE_GUEST_CHARGE',
      entityType: 'Stay',
      entityId: stay._id,
      summary: `${req.user.name} removed extra charge ${removedSummary}`,
      metadata: { bookingId: stay.bookingId, roomId: stay.roomId, chargeId },
      ipAddress: req.ip,
    });
    res.json({ success: true, data: { removed: true } });
  } catch (err) { next(err); }
}

async function listExpenses(req, res, next) {
  try {
    const { category, from, to, search } = req.query;
    const filter = {};
    if (category) filter.category = category;
    if (from || to) {
      filter.expenseDate = {};
      if (from) filter.expenseDate.$gte = new Date(`${from}T00:00:00.000Z`);
      if (to) filter.expenseDate.$lte = new Date(`${to}T23:59:59.999Z`);
    }
    if (search) {
      filter.$or = [
        { expenseNumber: new RegExp(search.trim(), 'i') },
        { description: new RegExp(search.trim(), 'i') },
        { vendorName: new RegExp(search.trim(), 'i') },
      ];
    }
    const expenses = await Expense.find(filter).populate('recordedBy', 'name employeeCode').sort({ expenseDate: -1, createdAt: -1 });
    const total = expenses.reduce((sum, expense) => sum + expense.amount, 0);
    res.json({ success: true, data: { expenses, total } });
  } catch (err) { next(err); }
}

async function createExpense(req, res, next) {
  try {
    const expenseNumber = `EXP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const expense = await Expense.create({
      ...req.body,
      expenseNumber,
      expenseDate: req.body.expenseDate ? new Date(req.body.expenseDate) : new Date(),
      recordedBy: req.user._id,
    });
    await logAudit({
      actor: req.user,
      action: 'RECORD_EXPENSE',
      entityType: 'Expense',
      entityId: expense._id,
      summary: `${req.user.name} recorded expense ₹${expense.amount} for ${expense.description}`,
      metadata: { category: expense.category, expenseNumber },
      ipAddress: req.ip,
    });
    res.status(201).json({ success: true, data: expense });
  } catch (err) { next(err); }
}

async function getProfitReport(req, res, next) {
  try {
    const period = req.query.period || 'month';
    const now = new Date();
    let from;
    if (period === 'today') from = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    else if (period === 'six_months') from = new Date(now.getFullYear(), now.getMonth() - 5, 1);
    else if (period === 'year') from = new Date(now.getFullYear(), 0, 1);
    else from = new Date(now.getFullYear(), now.getMonth(), 1);

    const payments = await Payment.find({ paidAt: { $gte: from, $lte: now } }).select('amount direction paidAt paymentMethod');
    const expenses = await Expense.find({ expenseDate: { $gte: from, $lte: now } }).select('amount category expenseDate');
    const received = payments.filter((entry) => entry.direction === 'received').reduce((sum, entry) => sum + entry.amount, 0);
    const refunds = payments.filter((entry) => entry.direction === 'refund').reduce((sum, entry) => sum + entry.amount, 0);
    const expenseTotal = expenses.reduce((sum, entry) => sum + entry.amount, 0);

    res.json({
      success: true,
      data: {
        period,
        from,
        to: now,
        received,
        refunds,
        netCollection: received - refunds,
        expenses: expenseTotal,
        profit: received - refunds - expenseTotal,
      },
    });
  } catch (err) { next(err); }
}

module.exports = { createPaymentSchema, listPayments, createPayment, getBookingAccounts, addStayCharge, removeStayCharge, createExpenseSchema, listExpenses, createExpense, getProfitReport };
