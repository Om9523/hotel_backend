const crypto = require('crypto');
const { z } = require('zod');
const TourBooking = require('../../models/tour/TourBooking');
const TourVoucher = require('../../models/tour/TourVoucher');
const TourVendorPayable = require('../../models/tour/TourVendorPayable');
const TourPayment = require('../../models/tour/TourPayment');
const TourInvoice = require('../../models/tour/TourInvoice');
const TourItinerary = require('../../models/tour/TourItinerary');
const TourItineraryVersion = require('../../models/tour/TourItineraryVersion');
const TourLead = require('../../models/tour/TourLead');
const TourCustomer = require('../../models/tour/TourCustomer');
const TourVendor = require('../../models/tour/TourVendor');
const TourFeedback = require('../../models/tour/TourFeedback');
const TourSetting = require('../../models/tour/TourSetting');
const ApiError = require('../../utils/ApiError');
const { uploadBufferToCloudinary } = require('../../config/cloudinary');
const { logAudit } = require('../../services/auditService');
const { createNotification } = require('../../services/notificationService');
const { generateBusinessCode } = require('../../services/tour/leadRoutingService');
const { generateVoucherPDF } = require('../../services/tour/tourPdfService');
const { assertNoVoucherConflict } = require('../../services/tour/vendorAvailabilityService');

const convertQuoteSchema = z.object({
  travelStartDate: z.string().optional(),
  travelEndDate: z.string().optional(),
  opsOwnerId: z.string().optional().nullable(),
  notes: z.string().trim().optional().default(''),
});

const createVoucherSchema = z.object({
  vendorId: z.string().optional().nullable(),
  serviceType: z.enum(['hotel', 'cab', 'guide', 'activity', 'other']),
  serviceTitle: z.string().trim().min(2),
  serviceDateFrom: z.string().optional().nullable(),
  serviceDateTo: z.string().optional().nullable(),
  hotelName: z.string().trim().optional().default(''),
  roomCategory: z.string().trim().optional().default(''),
  mealPlan: z.string().trim().optional().default(''),
  roomsCount: z.coerce.number().int().min(0).optional().default(1),
  driverName: z.string().trim().optional().default(''),
  driverPhone: z.string().trim().optional().default(''),
  vehicleNumber: z.string().trim().optional().default(''),
  pickupPoint: z.string().trim().optional().default(''),
  vendorStatus: z.enum(['requested', 'confirmed', 'reconfirmed', 'cancelled']).optional().default('requested'),
  confirmationRef: z.string().trim().optional().default(''),
  agreedVendorCost: z.coerce.number().min(0).optional().default(0),
  specialInstructions: z.string().trim().optional().default(''),
  allowMultipleFromVendor: z.boolean().optional().default(false),
});

/**
 * Convert an itinerary quotation version into a confirmed TourBooking.
 */
async function convertQuoteToBooking(req, res, next) {
  try {
    const version = await TourItineraryVersion.findById(req.params.versionId);
    if (!version) throw new ApiError(404, 'Quote version not found');

    const itinerary = await TourItinerary.findById(version.itineraryId).populate('destinationIds', 'name');
    if (!itinerary) throw new ApiError(404, 'Itinerary not found');

    const existing = await TourBooking.findOne({ acceptedVersionId: version._id });
    if (existing) {
      return res.json({ success: true, data: existing, alreadyConverted: true });
    }

    const lead = itinerary.leadId ? await TourLead.findById(itinerary.leadId) : null;
    const customerId = itinerary.customerId || lead?.customerId;
    if (!customerId) {
      throw new ApiError(400, 'Link this quote to a Lead/Customer before converting to a booking');
    }

    const startDate = req.body.travelStartDate
      ? new Date(req.body.travelStartDate)
      : version.travelStartDate || lead?.travelStartDate || new Date(Date.now() + 7 * 86400000);
    const endDate = req.body.travelEndDate
      ? new Date(req.body.travelEndDate)
      : new Date(startDate.getTime() + Math.max(1, itinerary.nights) * 86400000);

    const booking = await TourBooking.create({
      bookingNumber: generateBusinessCode('TR'),
      leadId: lead?._id || null,
      customerId,
      itineraryId: itinerary._id,
      acceptedVersionId: version._id,
      title: itinerary.title,
      destinationSummary: (itinerary.destinationIds || []).map((d) => d.name).join(', '),
      travelStartDate: startDate,
      travelEndDate: endDate,
      paxAdults: version.paxAdults,
      paxChildren: version.paxChildren,
      assignedAgentId: lead?.assignedTo || req.user._id,
      opsOwnerId: req.body.opsOwnerId || null,
      status: 'confirmed',
      taxableAmount: version.taxableAmount,
      gstPercent: version.gstPercent,
      gstAmount: version.gstAmount,
      grandTotal: version.sellingPriceTotal,
      estimatedInternalCost: version.totalInternalCost,
      notes: req.body.notes || '',
      createdBy: req.user._id,
    });

    if (version.status !== 'accepted') {
      version.status = 'accepted';
      version.respondedAt = new Date();
      await version.save();
    }

    if (lead) {
      lead.stage = 'booked';
      lead.activities.push({
        type: 'booking_created',
        summary: `${req.user.name} converted Quote V${version.versionNumber} to Booking ${booking.bookingNumber}`,
        actorId: req.user._id,
      });
      await lead.save();
    }

    await createNotification({
      targetRole: 'operations',
      type: 'tour_quote_accepted',
      title: `New Confirmed Tour: ${booking.bookingNumber}`,
      message: `${booking.title} (${booking.paxAdults} Adults) ready for vendor bookings & vouchers.`,
      entityType: 'TourBooking',
      entityId: booking._id,
    });

    await logAudit({
      actor: req.user,
      action: 'TOUR_BOOKING_CREATED',
      entityType: 'TourBooking',
      entityId: booking._id,
      summary: `${req.user.name} created Tour Booking ${booking.bookingNumber} (₹${booking.grandTotal})`,
      ipAddress: req.ip,
    });

    res.status(201).json({ success: true, data: booking });
  } catch (err) {
    next(err);
  }
}

async function listBookings(req, res, next) {
  try {
    const { status, search } = req.query;
    const filter = {};
    if (status) filter.status = status;
    if (search) {
      const rx = new RegExp(search.trim(), 'i');
      filter.$or = [{ bookingNumber: rx }, { title: rx }, { destinationSummary: rx }];
    }

    const bookings = await TourBooking.find(filter)
      .populate('customerId', 'name phone email')
      .populate('assignedAgentId opsOwnerId', 'name employeeCode')
      .sort({ travelStartDate: 1, createdAt: -1 })
      .limit(100);

    const ids = bookings.map((b) => b._id);
    const [payments, payables] = await Promise.all([
      TourPayment.find({ bookingId: { $in: ids } }).select('bookingId amount direction'),
      TourVendorPayable.find({ bookingId: { $in: ids }, status: { $ne: 'cancelled' } }).select(
        'bookingId agreedAmount paidAmount'
      ),
    ]);

    const enriched = bookings.map((b) => {
      const bid = b._id.toString();
      const bPays = payments.filter((p) => p.bookingId.toString() === bid);
      const netReceived = bPays.reduce(
        (sum, p) => sum + (p.direction === 'refund' ? -p.amount : p.amount),
        0
      );
      const bPayables = payables.filter((v) => v.bookingId.toString() === bid);
      const vendorCost = bPayables.reduce((sum, v) => sum + v.agreedAmount, 0);
      return {
        ...b.toObject(),
        receivedAmount: netReceived,
        balanceDue: Math.max(0, b.grandTotal - netReceived),
        vendorCostCommitted: vendorCost,
      };
    });

    res.json({ success: true, data: enriched });
  } catch (err) {
    next(err);
  }
}

async function getBooking(req, res, next) {
  try {
    const booking = await TourBooking.findById(req.params.id)
      .populate('customerId')
      .populate('assignedAgentId opsOwnerId createdBy', 'name employeeCode')
      .populate('acceptedVersionId');
    if (!booking) throw new ApiError(404, 'Tour booking not found');

    const [vouchers, invoices, payments, payables, feedback] = await Promise.all([
      TourVoucher.find({ bookingId: booking._id }).populate('vendorId', 'name code phone category'),
      TourInvoice.find({ bookingId: booking._id }).sort({ issuedAt: -1 }),
      TourPayment.find({ bookingId: booking._id }).populate('recordedBy', 'name employeeCode').sort({ paidAt: -1 }),
      TourVendorPayable.find({ bookingId: booking._id }).populate('vendorId', 'name code category'),
      TourFeedback.findOne({ bookingId: booking._id }),
    ]);

    const netReceived = payments.reduce(
      (sum, p) => sum + (p.direction === 'refund' ? -p.amount : p.amount),
      0
    );
    const activePayables = payables.filter((p) => p.status !== 'cancelled');
    const totalVendorCost = activePayables.reduce((sum, p) => sum + p.agreedAmount, 0);
    const totalVendorPaid = activePayables.reduce((sum, p) => sum + p.paidAmount, 0);

    res.json({
      success: true,
      data: {
        booking,
        vouchers,
        invoices,
        payments,
        payables,
        feedback,
        summary: {
          grandTotal: booking.grandTotal,
          netReceived,
          customerDue: Math.max(0, booking.grandTotal - netReceived),
          totalVendorCost,
          totalVendorPaid,
          vendorDue: Math.max(0, totalVendorCost - totalVendorPaid),
          estimatedProfit: booking.taxableAmount - (totalVendorCost || booking.estimatedInternalCost),
        },
      },
    });
  } catch (err) {
    next(err);
  }
}

async function updateBookingStatus(req, res, next) {
  try {
    const booking = await TourBooking.findById(req.params.id);
    if (!booking) throw new ApiError(404, 'Tour booking not found');

    const { status, cancellationReason, opsOwnerId } = req.body;
    if (status) booking.status = status;
    if (opsOwnerId !== undefined) booking.opsOwnerId = opsOwnerId || null;
    if (status === 'cancelled') {
      booking.cancellationReason = cancellationReason || '';
      booking.cancelledAt = new Date();
    }
    await booking.save();

    if (status === 'completed') {
      await TourFeedback.findOneAndUpdate(
        { bookingId: booking._id },
        {
          $setOnInsert: {
            bookingId: booking._id,
            customerId: booking.customerId,
            token: crypto.randomBytes(10).toString('hex'),
          },
        },
        { upsert: true }
      );
    }

    res.json({ success: true, data: booking });
  } catch (err) {
    next(err);
  }
}

async function addPassenger(req, res, next) {
  try {
    const booking = await TourBooking.findById(req.params.id);
    if (!booking) throw new ApiError(404, 'Tour booking not found');
    booking.passengers.push(req.body);
    await booking.save();
    res.status(201).json({ success: true, data: booking.passengers });
  } catch (err) {
    next(err);
  }
}

async function uploadBookingDocument(req, res, next) {
  try {
    if (!req.file) throw new ApiError(400, 'Document file is required');
    const booking = await TourBooking.findById(req.params.id);
    if (!booking) throw new ApiError(404, 'Tour booking not found');

    const publicId = `tour_doc_${booking.bookingNumber}_${Date.now()}`;
    const isPdf = req.file.mimetype === 'application/pdf';
    const uploaded = await uploadBufferToCloudinary(req.file.buffer, {
      folder: 'vion-holidays/documents',
      publicId,
      resourceType: isPdf ? 'auto' : 'image',
      fileExtension: isPdf ? 'pdf' : 'jpg',
    });

    booking.documents.push({
      title: req.body.title || req.file.originalname || 'Travel Document',
      category: req.body.category || 'other',
      url: uploaded.secure_url,
      publicId: uploaded.public_id,
      uploadedBy: req.user._id,
    });
    await booking.save();

    res.status(201).json({ success: true, data: booking.documents[booking.documents.length - 1] });
  } catch (err) {
    next(err);
  }
}

async function createVoucher(req, res, next) {
  try {
    const booking = await TourBooking.findById(req.params.id);
    if (!booking) throw new ApiError(404, 'Tour booking not found');

    const { allowMultipleFromVendor, ...voucherFields } = req.body;
    const effectiveFrom = voucherFields.serviceDateFrom
      ? new Date(voucherFields.serviceDateFrom)
      : booking.travelStartDate;
    const effectiveTo = voucherFields.serviceDateTo
      ? new Date(voucherFields.serviceDateTo)
      : booking.travelEndDate;

    await assertNoVoucherConflict({
      vendorId: voucherFields.vendorId,
      serviceType: voucherFields.serviceType,
      vendorStatus: voucherFields.vendorStatus,
      vehicleNumber: voucherFields.vehicleNumber,
      driverPhone: voucherFields.driverPhone,
      dateFrom: effectiveFrom,
      dateTo: effectiveTo,
      allowMultipleFromVendor,
    });

    const voucher = await TourVoucher.create({
      voucherNumber: generateBusinessCode('VCH'),
      bookingId: booking._id,
      ...voucherFields,
      serviceDateFrom: effectiveFrom,
      serviceDateTo: effectiveTo,
      issuedBy: req.user._id,
    });

    if (voucher.vendorId && voucher.agreedVendorCost > 0) {
      await TourVendorPayable.create({
        bookingId: booking._id,
        voucherId: voucher._id,
        vendorId: voucher.vendorId,
        description: `${voucher.serviceType.toUpperCase()}: ${voucher.serviceTitle} (${voucher.voucherNumber})`,
        agreedAmount: voucher.agreedVendorCost,
        dueDate: booking.travelStartDate,
        createdBy: req.user._id,
      });
    }

    res.status(201).json({ success: true, data: voucher });
  } catch (err) {
    next(err);
  }
}

async function updateVoucher(req, res, next) {
  try {
    const existing = await TourVoucher.findById(req.params.voucherId);
    if (!existing) throw new ApiError(404, 'Voucher not found');

    const booking = await TourBooking.findById(existing.bookingId);
    const { allowMultipleFromVendor, ...updateFields } = req.body;

    const effectiveFrom =
      updateFields.serviceDateFrom !== undefined
        ? updateFields.serviceDateFrom
          ? new Date(updateFields.serviceDateFrom)
          : booking?.travelStartDate
        : existing.serviceDateFrom || booking?.travelStartDate;
    const effectiveTo =
      updateFields.serviceDateTo !== undefined
        ? updateFields.serviceDateTo
          ? new Date(updateFields.serviceDateTo)
          : booking?.travelEndDate
        : existing.serviceDateTo || booking?.travelEndDate;

    await assertNoVoucherConflict({
      excludeVoucherId: existing._id.toString(),
      vendorId: updateFields.vendorId !== undefined ? updateFields.vendorId : existing.vendorId,
      serviceType: updateFields.serviceType ?? existing.serviceType,
      vendorStatus: updateFields.vendorStatus ?? existing.vendorStatus,
      vehicleNumber: updateFields.vehicleNumber ?? existing.vehicleNumber,
      driverPhone: updateFields.driverPhone ?? existing.driverPhone,
      dateFrom: effectiveFrom,
      dateTo: effectiveTo,
      allowMultipleFromVendor: Boolean(allowMultipleFromVendor),
    });

    const voucher = await TourVoucher.findByIdAndUpdate(
      req.params.voucherId,
      {
        ...updateFields,
        ...(updateFields.serviceDateFrom !== undefined ? { serviceDateFrom: effectiveFrom } : {}),
        ...(updateFields.serviceDateTo !== undefined ? { serviceDateTo: effectiveTo } : {}),
      },
      { new: true }
    );

    if (voucher.vendorId && updateFields.agreedVendorCost !== undefined) {
      await TourVendorPayable.findOneAndUpdate(
        { voucherId: voucher._id },
        {
          agreedAmount: Number(updateFields.agreedVendorCost),
          status: voucher.vendorStatus === 'cancelled' ? 'cancelled' : undefined,
        }
      );
    }
    res.json({ success: true, data: voucher });
  } catch (err) {
    next(err);
  }
}

async function downloadVoucherPdf(req, res, next) {
  try {
    const voucher = await TourVoucher.findById(req.params.voucherId);
    if (!voucher) throw new ApiError(404, 'Voucher not found');

    const [booking, vendor, settings] = await Promise.all([
      TourBooking.findById(voucher.bookingId),
      voucher.vendorId ? TourVendor.findById(voucher.vendorId) : null,
      TourSetting.getConfig(),
    ]);
    const customer = booking ? await TourCustomer.findById(booking.customerId) : null;

    const buffer = await generateVoucherPDF(voucher, booking, customer, vendor, settings);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Voucher-${voucher.voucherNumber}.pdf"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}

module.exports = {
  convertQuoteSchema,
  createVoucherSchema,
  convertQuoteToBooking,
  listBookings,
  getBooking,
  updateBookingStatus,
  addPassenger,
  uploadBookingDocument,
  createVoucher,
  updateVoucher,
  downloadVoucherPdf,
};
