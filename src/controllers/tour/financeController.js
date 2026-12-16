const { z } = require('zod');
const TourPayment = require('../../models/tour/TourPayment');
const TourInvoice = require('../../models/tour/TourInvoice');
const TourBooking = require('../../models/tour/TourBooking');
const TourCustomer = require('../../models/tour/TourCustomer');
const TourVendorPayable = require('../../models/tour/TourVendorPayable');
const TourLead = require('../../models/tour/TourLead');
const TourSetting = require('../../models/tour/TourSetting');
const ApiError = require('../../utils/ApiError');
const { logAudit } = require('../../services/auditService');
const { generateBusinessCode } = require('../../services/tour/leadRoutingService');
const { generateInvoicePDF } = require('../../services/tour/tourPdfService');

const recordPaymentSchema = z.object({
  bookingId: z.string().min(1),
  invoiceId: z.string().optional().nullable(),
  direction: z.enum(['received', 'refund']).default('received'),
  milestoneLabel: z.string().trim().optional().default('Advance'),
  amount: z.coerce.number().positive(),
  method: z.enum(['cash', 'upi', 'card', 'bank_transfer', 'cheque', 'razorpay', 'other']).default('upi'),
  referenceNumber: z.string().trim().optional().default(''),
  paidAt: z.string().optional(),
  notes: z.string().trim().optional().default(''),
});

const createInvoiceSchema = z.object({
  bookingId: z.string().min(1),
  customerGstin: z.string().trim().optional().default(''),
  placeOfSupplyState: z.string().trim().optional().default(''),
  gstPercent: z.coerce.number().min(0).max(28).optional(),
  notes: z.string().trim().optional().default(''),
});

const recordPayoutSchema = z.object({
  amount: z.coerce.number().positive(),
  method: z.enum(['cash', 'upi', 'bank_transfer', 'card', 'cheque', 'other']).default('bank_transfer'),
  referenceNumber: z.string().trim().optional().default(''),
  notes: z.string().trim().optional().default(''),
});

async function listPayments(req, res, next) {
  try {
    const filter = {};
    if (req.query.bookingId) filter.bookingId = req.query.bookingId;
    if (req.query.method) filter.method = req.query.method;
    const payments = await TourPayment.find(filter)
      .populate('bookingId', 'bookingNumber title grandTotal')
      .populate('customerId', 'name phone')
      .populate('recordedBy', 'name employeeCode')
      .sort({ paidAt: -1 })
      .limit(150);
    res.json({ success: true, data: payments });
  } catch (err) {
    next(err);
  }
}

async function recordPayment(req, res, next) {
  try {
    const booking = await TourBooking.findById(req.body.bookingId);
    if (!booking) throw new ApiError(404, 'Tour booking not found');

    const payment = await TourPayment.create({
      receiptNumber: generateBusinessCode('TRCPT'),
      bookingId: booking._id,
      invoiceId: req.body.invoiceId || null,
      customerId: booking.customerId,
      direction: req.body.direction,
      milestoneLabel: req.body.milestoneLabel,
      amount: req.body.amount,
      method: req.body.method,
      referenceNumber: req.body.referenceNumber,
      paidAt: req.body.paidAt ? new Date(req.body.paidAt) : new Date(),
      notes: req.body.notes,
      recordedBy: req.user._id,
    });

    // Update linked GST invoice payment status if any exists
    const invoice = req.body.invoiceId
      ? await TourInvoice.findById(req.body.invoiceId)
      : await TourInvoice.findOne({ bookingId: booking._id, status: { $ne: 'cancelled' } });

    if (invoice) {
      const bookingPayments = await TourPayment.find({ bookingId: booking._id }).select('amount direction');
      const netPaid = bookingPayments.reduce(
        (sum, p) => sum + (p.direction === 'refund' ? -p.amount : p.amount),
        0
      );
      invoice.status =
        netPaid >= invoice.totalAmount ? 'paid' : netPaid > 0 ? 'partially_paid' : 'issued';
      await invoice.save();
    }

    await logAudit({
      actor: req.user,
      action: req.body.direction === 'refund' ? 'TOUR_PAYMENT_REFUND' : 'TOUR_PAYMENT_RECEIVED',
      entityType: 'TourPayment',
      entityId: payment._id,
      summary: `${req.user.name} recorded ${req.body.direction} ₹${payment.amount} for ${booking.bookingNumber}`,
      ipAddress: req.ip,
    });

    res.status(201).json({ success: true, data: payment });
  } catch (err) {
    next(err);
  }
}

async function listInvoices(req, res, next) {
  try {
    const invoices = await TourInvoice.find()
      .populate('bookingId', 'bookingNumber title status')
      .sort({ issuedAt: -1 })
      .limit(100);
    res.json({ success: true, data: invoices });
  } catch (err) {
    next(err);
  }
}

async function createInvoice(req, res, next) {
  try {
    const booking = await TourBooking.findById(req.body.bookingId);
    if (!booking) throw new ApiError(404, 'Tour booking not found');

    const [customer, settings, existingPayments] = await Promise.all([
      TourCustomer.findById(booking.customerId),
      TourSetting.getConfig(),
      TourPayment.find({ bookingId: booking._id }).select('amount direction'),
    ]);

    const gstPercent = req.body.gstPercent ?? booking.gstPercent ?? settings.defaultGstPercent;
    const taxableAmount = booking.taxableAmount || booking.grandTotal;
    const gstAmount = Math.round(taxableAmount * (gstPercent / 100));
    const totalAmount = taxableAmount + gstAmount;

    const supplyState = req.body.placeOfSupplyState || customer?.state || settings.state || 'Delhi';
    const isSameState = supplyState.toLowerCase() === (settings.state || 'Delhi').toLowerCase();
    const cgst = isSameState ? Math.round((gstAmount / 2) * 100) / 100 : 0;
    const sgst = isSameState ? gstAmount - cgst : 0;
    const igst = isSameState ? 0 : gstAmount;

    const netPaid = existingPayments.reduce(
      (sum, p) => sum + (p.direction === 'refund' ? -p.amount : p.amount),
      0
    );

    const invoice = await TourInvoice.create({
      invoiceNumber: generateBusinessCode('INV'),
      bookingId: booking._id,
      customerId: booking.customerId,
      customerName: customer?.name || 'Customer',
      customerPhone: customer?.phone || '',
      customerAddress: customer?.address || '',
      customerGstin: req.body.customerGstin || customer?.gstin || '',
      placeOfSupplyState: supplyState,
      sacCode: settings.sacCode || '998552',
      taxableAmount,
      gstPercent,
      cgst,
      sgst,
      igst,
      totalAmount,
      status: netPaid >= totalAmount ? 'paid' : netPaid > 0 ? 'partially_paid' : 'issued',
      notes: req.body.notes,
      issuedBy: req.user._id,
    });

    res.status(201).json({ success: true, data: invoice });
  } catch (err) {
    next(err);
  }
}

async function downloadInvoicePdf(req, res, next) {
  try {
    const invoice = await TourInvoice.findById(req.params.invoiceId);
    if (!invoice) throw new ApiError(404, 'Invoice not found');
    const [booking, settings] = await Promise.all([
      TourBooking.findById(invoice.bookingId),
      TourSetting.getConfig(),
    ]);

    const buffer = await generateInvoicePDF(invoice, booking, settings);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Invoice-${invoice.invoiceNumber}.pdf"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}

async function listPayables(req, res, next) {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.vendorId) filter.vendorId = req.query.vendorId;
    const payables = await TourVendorPayable.find(filter)
      .populate('bookingId', 'bookingNumber title travelStartDate')
      .populate('vendorId', 'name code category phone')
      .sort({ dueDate: 1, createdAt: -1 })
      .limit(150);
    res.json({ success: true, data: payables });
  } catch (err) {
    next(err);
  }
}

async function createPayable(req, res, next) {
  try {
    const payable = await TourVendorPayable.create({ ...req.body, createdBy: req.user._id });
    res.status(201).json({ success: true, data: payable });
  } catch (err) {
    next(err);
  }
}

async function recordVendorPayout(req, res, next) {
  try {
    const payable = await TourVendorPayable.findById(req.params.id);
    if (!payable) throw new ApiError(404, 'Vendor payable not found');

    payable.payouts.push({ ...req.body, paidBy: req.user._id });
    payable.paidAmount = payable.payouts.reduce((sum, p) => sum + p.amount, 0);
    payable.status =
      payable.paidAmount >= payable.agreedAmount
        ? 'paid'
        : payable.paidAmount > 0
          ? 'partial'
          : 'pending';
    await payable.save();

    await logAudit({
      actor: req.user,
      action: 'TOUR_VENDOR_PAYOUT',
      entityType: 'TourVendorPayable',
      entityId: payable._id,
      summary: `${req.user.name} paid supplier ₹${req.body.amount} (${payable.description})`,
      ipAddress: req.ip,
    });

    res.json({ success: true, data: payable });
  } catch (err) {
    next(err);
  }
}

async function getTourDashboardAndReports(req, res, next) {
  try {
    const now = new Date();
    const inSevenDays = new Date(now.getTime() + 7 * 86400000);

    const [leads, bookings, payments, payables] = await Promise.all([
      TourLead.find().populate('assignedTo', 'name employeeCode'),
      TourBooking.find({ status: { $ne: 'cancelled' } })
        .populate('assignedAgentId', 'name employeeCode')
        .populate('customerId', 'name phone'),
      TourPayment.find().select('bookingId amount direction'),
      TourVendorPayable.find({ status: { $ne: 'cancelled' } }).select('bookingId agreedAmount paidAmount'),
    ]);

    const pipelineCounts = {};
    let followUpsDue = 0;
    for (const l of leads) {
      pipelineCounts[l.stage] = (pipelineCounts[l.stage] || 0) + 1;
      if (l.nextFollowUpAt && new Date(l.nextFollowUpAt) <= inSevenDays && !['booked', 'lost'].includes(l.stage)) {
        followUpsDue += 1;
      }
    }

    let totalSales = 0;
    let totalCollected = 0;
    let totalVendorCost = 0;
    let totalVendorPaid = 0;

    const agentMap = new Map();
    const destMap = new Map();
    const bookingProfitList = [];

    for (const b of bookings) {
      const bid = b._id.toString();
      const bPays = payments.filter((p) => p.bookingId.toString() === bid);
      const received = bPays.reduce((s, p) => s + (p.direction === 'refund' ? -p.amount : p.amount), 0);
      const bVendor = payables.filter((v) => v.bookingId.toString() === bid);
      const vCost = bVendor.reduce((s, v) => s + v.agreedAmount, 0) || b.estimatedInternalCost || 0;
      const vPaid = bVendor.reduce((s, v) => s + v.paidAmount, 0);

      totalSales += b.grandTotal;
      totalCollected += received;
      totalVendorCost += vCost;
      totalVendorPaid += vPaid;

      const profit = b.taxableAmount - vCost;
      bookingProfitList.push({
        _id: b._id,
        bookingNumber: b.bookingNumber,
        title: b.title,
        customerName: b.customerId?.name || 'Customer',
        grandTotal: b.grandTotal,
        received,
        customerDue: Math.max(0, b.grandTotal - received),
        vendorCost: vCost,
        vendorPaid: vPaid,
        profit,
      });

      const agentKey = b.assignedAgentId?._id?.toString() || 'unassigned';
      const agentRow = agentMap.get(agentKey) || {
        agentName: b.assignedAgentId?.name || 'Unassigned',
        bookingsCount: 0,
        salesTotal: 0,
        profitTotal: 0,
      };
      agentRow.bookingsCount += 1;
      agentRow.salesTotal += b.grandTotal;
      agentRow.profitTotal += profit;
      agentMap.set(agentKey, agentRow);

      const destKey = b.destinationSummary || 'Custom Domestic';
      const destRow = destMap.get(destKey) || { destination: destKey, bookingsCount: 0, salesTotal: 0 };
      destRow.bookingsCount += 1;
      destRow.salesTotal += b.grandTotal;
      destMap.set(destKey, destRow);
    }

    const upcomingDepartures = bookings
      .filter((b) => b.travelStartDate >= new Date(now.getTime() - 86400000) && b.travelStartDate <= inSevenDays)
      .slice(0, 10);

    res.json({
      success: true,
      data: {
        pipelineCounts,
        totalLeads: leads.length,
        followUpsDue,
        totalBookings: bookings.length,
        upcomingDepartures,
        financials: {
          totalSales,
          totalCollected,
          totalReceivables: Math.max(0, totalSales - totalCollected),
          totalVendorCost,
          totalVendorPaid,
          totalPayablesDue: Math.max(0, totalVendorCost - totalVendorPaid),
          estimatedNetProfit: totalSales - totalVendorCost,
        },
        bookingProfitList: bookingProfitList.slice(0, 50),
        agentWiseSales: Array.from(agentMap.values()),
        destinationWiseSales: Array.from(destMap.values()),
      },
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  recordPaymentSchema,
  createInvoiceSchema,
  recordPayoutSchema,
  listPayments,
  recordPayment,
  listInvoices,
  createInvoice,
  downloadInvoicePdf,
  listPayables,
  createPayable,
  recordVendorPayout,
  getTourDashboardAndReports,
};
