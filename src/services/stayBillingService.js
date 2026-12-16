const Booking = require('../models/Booking');
const Payment = require('../models/Payment');
const Stay = require('../models/Stay');
const ApiError = require('../utils/ApiError');

function computePaymentNet(payments) {
  let received = 0;
  let refunded = 0;
  for (const payment of payments) {
    if (payment.direction === 'refund') {
      refunded += payment.amount || 0;
    } else {
      received += payment.amount || 0;
    }
  }
  return { received, refunded, netPaid: received - refunded };
}

function getStayBaseRoomCharges(stay) {
  const discountAmount = Number(stay.discountAmount || 0);
  const netRoomCharges = Math.max(
    0,
    stay.amountToPay !== undefined && stay.amountToPay !== null
      ? Number(stay.amountToPay)
      : Number(stay.roomRate || 0) - discountAmount
  );
  const roomCharges = Math.max(netRoomCharges, netRoomCharges + discountAmount);
  const additionalCharges = stay.additionalCharges || [];
  const additionalChargesTotal = additionalCharges.reduce(
    (sum, item) => sum + Number(item.amount || 0),
    0
  );
  return {
    roomCharges,
    discountAmount,
    netRoomCharges,
    additionalChargesTotal,
    totalCharges: netRoomCharges + additionalChargesTotal,
  };
}

/**
 * Batch-computes live billing & dues for a list of stays (both walk-in and booking-linked).
 * Returns a Map<stayIdString, billingSummary>.
 */
async function buildStayBillingMap(stays) {
  const map = new Map();
  if (!stays || stays.length === 0) return map;

  const stayIds = stays.map((s) => s._id);
  const bookingIds = [
    ...new Set(
      stays
        .map((s) => (s.bookingId?._id || s.bookingId)?.toString())
        .filter(Boolean)
    ),
  ];

  // Fetch related bookings, sibling stays (for multi-room booking allocation), and payments in parallel
  const [bookings, siblingStays, directPayments] = await Promise.all([
    bookingIds.length
      ? Booking.find({ _id: { $in: bookingIds } }).select(
          'bookingNumber guestName rooms grossAmount discountAmount advanceAmount paymentStatus checkInAt checkOutAt'
        )
      : [],
    bookingIds.length
      ? Stay.find({ bookingId: { $in: bookingIds } }).select(
          '_id bookingId roomRate discountAmount amountToPay additionalCharges status'
        )
      : [],
    Payment.find({
      $or: [
        { stayId: { $in: stayIds } },
        ...(bookingIds.length ? [{ bookingId: { $in: bookingIds } }] : []),
      ],
    })
      .select('stayId bookingId amount direction paymentMethod receiptNumber paidAt type')
      .sort({ paidAt: -1 }),
  ]);

  const bookingMap = new Map(bookings.map((b) => [b._id.toString(), b]));

  // Direct payments mapped by stayId
  const paymentsByStay = new Map();
  const bookingUnlinkedPool = new Map();
  const bookingAllPayments = new Map();

  for (const payment of directPayments) {
    const sid = payment.stayId?.toString();
    const bid = payment.bookingId?.toString();
    if (sid) {
      if (!paymentsByStay.has(sid)) paymentsByStay.set(sid, []);
      paymentsByStay.get(sid).push(payment);
    }
    if (bid) {
      if (!bookingAllPayments.has(bid)) bookingAllPayments.set(bid, []);
      bookingAllPayments.get(bid).push(payment);
      if (!sid) {
        const delta = payment.direction === 'refund' ? -payment.amount : payment.amount;
        bookingUnlinkedPool.set(bid, (bookingUnlinkedPool.get(bid) || 0) + delta);
      }
    }
  }

  // Group sibling stays by bookingId to compute booking-level totals & fair unlinked advance allocation
  const staysByBooking = new Map();
  for (const s of siblingStays) {
    const bid = s.bookingId?.toString();
    if (!bid) continue;
    if (!staysByBooking.has(bid)) staysByBooking.set(bid, []);
    staysByBooking.get(bid).push(s);
  }

  const bookingAllocatedCredit = new Map();
  const bookingSummaryById = new Map();

  for (const booking of bookings) {
    const bid = booking._id.toString();
    const bStays = staysByBooking.get(bid) || [];
    const nights = Math.max(
      1,
      Math.ceil((new Date(booking.checkOutAt) - new Date(booking.checkInAt)) / 86400000)
    );
    const activeRooms = (booking.rooms || []).filter((r) => r.status !== 'cancelled');
    const calcRoomGross = activeRooms.reduce(
      (sum, r) => sum + Number(r.ratePerNight || 0) * nights,
      0
    );
    const gross = Number(booking.grossAmount || calcRoomGross);
    const netBookingRoomCharges = Math.max(0, gross - Number(booking.discountAmount || 0));
    const bookingExtras = bStays.reduce(
      (sum, s) =>
        sum +
        (s.additionalCharges || []).reduce((eSum, c) => eSum + Number(c.amount || 0), 0),
      0
    );
    const bookingTotalCharges = netBookingRoomCharges + bookingExtras;
    const { netPaid: bookingPaidAmount } = computePaymentNet(bookingAllPayments.get(bid) || []);
    const bookingBalanceDue = Math.max(0, bookingTotalCharges - bookingPaidAmount);

    bookingSummaryById.set(bid, {
      bookingNumber: booking.bookingNumber,
      bookingGrossAmount: gross,
      bookingDiscountAmount: Number(booking.discountAmount || 0),
      bookingNetRoomCharges: netBookingRoomCharges,
      bookingTotalCharges,
      bookingPaidAmount,
      bookingBalanceDue,
      activeRoomsCount: activeRooms.length,
      staysCount: bStays.length,
    });

    // Allocate unlinked booking-level pool (advances recorded before/without stayId) across sibling stays
    let unlinkedRemaining = Math.max(0, bookingUnlinkedPool.get(bid) || 0);
    const stayEntries = bStays.map((s) => {
      const base = getStayBaseRoomCharges(s);
      const { netPaid: directPaid } = computePaymentNet(paymentsByStay.get(s._id.toString()) || []);
      const isSingleActiveRoom = bStays.length === 1 && activeRooms.length <= 1;
      const effectiveNetRoom = isSingleActiveRoom ? netBookingRoomCharges : base.netRoomCharges;
      const effectiveTotal = effectiveNetRoom + base.additionalChargesTotal;
      return {
        sid: s._id.toString(),
        netRoomCharges: effectiveNetRoom,
        totalCharges: effectiveTotal,
        directPaid,
      };
    });

    // Pass 1: cover room base charges proportionally up to each stay's netRoomCharges
    const totalRoomWeight = stayEntries.reduce((sum, e) => sum + e.netRoomCharges, 0);
    for (const entry of stayEntries) {
      if (unlinkedRemaining <= 0) break;
      const share =
        totalRoomWeight > 0
          ? Math.min(
              entry.netRoomCharges,
              Math.round((unlinkedRemaining * entry.netRoomCharges) / totalRoomWeight)
            )
          : 0;
      const roomNeed = Math.max(0, entry.netRoomCharges - entry.directPaid);
      const alloc = Math.min(roomNeed, share, unlinkedRemaining);
      bookingAllocatedCredit.set(entry.sid, alloc);
      unlinkedRemaining -= alloc;
    }

    // Pass 2: if unlinked pool still remains (e.g., advance covered rounding or extras), cover remaining charges
    for (const entry of stayEntries) {
      if (unlinkedRemaining <= 0) break;
      const currentCredit = bookingAllocatedCredit.get(entry.sid) || 0;
      const remainingNeed = Math.max(0, entry.totalCharges - entry.directPaid - currentCredit);
      const alloc = Math.min(remainingNeed, unlinkedRemaining);
      bookingAllocatedCredit.set(entry.sid, currentCredit + alloc);
      unlinkedRemaining -= alloc;
    }
  }

  for (const stay of stays) {
    const sid = stay._id.toString();
    const bid = (stay.bookingId?._id || stay.bookingId)?.toString() || null;
    const base = getStayBaseRoomCharges(stay);
    const { netPaid: directPaidAmount } = computePaymentNet(paymentsByStay.get(sid) || []);

    if (bid && bookingMap.has(bid)) {
      const allocatedCredit = bookingAllocatedCredit.get(sid) || 0;
      const bSum = bookingSummaryById.get(bid);
      const isSingleActiveRoom = bSum.staysCount === 1 && bSum.activeRoomsCount <= 1;
      const roomCharges = isSingleActiveRoom ? bSum.bookingGrossAmount : base.roomCharges;
      const discountAmount = isSingleActiveRoom ? bSum.bookingDiscountAmount : base.discountAmount;
      const netRoomCharges = isSingleActiveRoom ? bSum.bookingNetRoomCharges : base.netRoomCharges;
      const totalCharges = netRoomCharges + base.additionalChargesTotal;
      const paidAmount = isSingleActiveRoom ? bSum.bookingPaidAmount : directPaidAmount + allocatedCredit;
      const rawBalanceDue = Math.max(0, totalCharges - paidAmount);
      const balanceDue = isSingleActiveRoom
        ? bSum.bookingBalanceDue
        : (bSum.bookingBalanceDue <= 0 ? 0 : rawBalanceDue);

      map.set(sid, {
        ...base,
        roomCharges,
        discountAmount,
        netRoomCharges,
        totalCharges,
        directPaidAmount,
        allocatedBookingAdvance: allocatedCredit,
        paidAmount,
        balanceDue,
        overpaidAmount: Math.max(0, paidAmount - totalCharges),
        isBookingLinked: true,
        bookingId: bid,
        bookingNumber: bSum.bookingNumber,
        bookingTotalCharges: bSum.bookingTotalCharges,
        bookingPaidAmount: bSum.bookingPaidAmount,
        bookingBalanceDue: bSum.bookingBalanceDue,
      });
    } else {
      const balanceDue = Math.max(0, base.totalCharges - directPaidAmount);
      map.set(sid, {
        ...base,
        directPaidAmount,
        allocatedBookingAdvance: 0,
        paidAmount: directPaidAmount,
        balanceDue,
        overpaidAmount: Math.max(0, directPaidAmount - base.totalCharges),
        isBookingLinked: false,
        bookingId: null,
        bookingNumber: null,
        bookingTotalCharges: null,
        bookingPaidAmount: null,
        bookingBalanceDue: null,
      });
    }
  }

  return map;
}

/**
 * Full itemized folio for a single Stay (used by GET /api/stays/:stayId/folio).
 */
async function getStayFolioDetails(stayId) {
  const stay = await Stay.findById(stayId)
    .populate('roomId', 'roomNumber floor type ratePerNight status')
    .populate('checkedInBy checkedOutBy', 'name employeeCode')
    .populate('additionalCharges.addedBy', 'name employeeCode')
    .populate('bookingId', 'bookingNumber status checkInAt checkOutAt grossAmount discountAmount advanceAmount paymentStatus');

  if (!stay) {
    throw new ApiError(404, 'Stay not found');
  }

  const bookingId = stay.bookingId?._id || null;
  const [billingMap, payments] = await Promise.all([
    buildStayBillingMap([stay]),
    Payment.find(
      bookingId
        ? { $or: [{ stayId: stay._id }, { bookingId, stayId: null }] }
        : { stayId: stay._id }
    )
      .populate('receivedBy', 'name employeeCode')
      .sort({ paidAt: -1 }),
  ]);

  const summary = billingMap.get(stay._id.toString());

  return {
    stay,
    room: stay.roomId,
    booking: stay.bookingId || null,
    additionalCharges: stay.additionalCharges || [],
    payments,
    summary,
  };
}

module.exports = {
  buildStayBillingMap,
  getStayFolioDetails,
  getStayBaseRoomCharges,
};
