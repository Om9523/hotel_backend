const express = require('express');
const multer = require('multer');
const router = express.Router();

const { requireAuth, requirePasswordChanged } = require('../../middleware/auth');
const { requireRoles } = require('../../middleware/rbac');
const { validate } = require('../../middleware/validate');

const masterController = require('../../controllers/tour/masterController');
const leadController = require('../../controllers/tour/leadController');
const itineraryController = require('../../controllers/tour/itineraryController');
const bookingController = require('../../controllers/tour/bookingController');
const financeController = require('../../controllers/tour/financeController');
const publicController = require('../../controllers/tour/publicController');
const webhookController = require('../../controllers/tour/webhookController');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
});

const TOUR_READ_ALL = ['super_admin', 'manager', 'sales_agent', 'operations', 'accounts'];

// ---------------------------------------------------------------------------
// 1. PUBLIC WEBHOOKS & CUSTOMER SHARE LINKS (No staff JWT required)
// ---------------------------------------------------------------------------
router.get('/webhooks/whatsapp', webhookController.verifyWhatsAppWebhook);
router.post('/webhooks/whatsapp', webhookController.handleWhatsAppWebhook);

router.get('/public/quotes/:token', publicController.getPublicQuote);
router.post('/public/quotes/:token/respond', publicController.respondToPublicQuote);
router.get('/public/quotes/:token/pdf', publicController.downloadPublicQuotePdf);
router.get('/public/feedback/:token', publicController.getPublicFeedback);
router.post('/public/feedback/:token', publicController.submitPublicFeedback);

// ---------------------------------------------------------------------------
// 2. PROTECTED STAFF ENDPOINTS (No requirePunchIn — Tour attendance disabled)
// ---------------------------------------------------------------------------
router.use(requireAuth, requirePasswordChanged);

// Settings
router.get('/settings', requireRoles(...TOUR_READ_ALL), masterController.getSettings);
router.patch(
  '/settings',
  requireRoles('manager'),
  validate(masterController.updateSettingsSchema),
  masterController.updateSettings
);

// Master Data (Destinations, Vendors, Hotels & Rates, Vehicles, Activities, Customers)
router.get('/destinations', requireRoles(...TOUR_READ_ALL), masterController.listDestinations);
router.post('/destinations', requireRoles('manager', 'operations'), validate(masterController.destinationSchema), masterController.createDestination);
router.patch('/destinations/:id', requireRoles('manager', 'operations'), masterController.updateDestination);

router.get('/vendors', requireRoles(...TOUR_READ_ALL), masterController.listTourVendors);
router.get('/vendors/schedule', requireRoles(...TOUR_READ_ALL), masterController.getTourVendorSchedule);
router.post('/vendors', requireRoles('manager', 'operations', 'accounts'), validate(masterController.vendorSchema), masterController.createTourVendor);
router.patch('/vendors/:id', requireRoles('manager', 'operations', 'accounts'), masterController.updateTourVendor);

router.get('/hotels', requireRoles(...TOUR_READ_ALL), masterController.listHotels);
router.post('/hotels', requireRoles('manager', 'operations'), validate(masterController.hotelSchema), masterController.createHotel);
router.post('/hotels/:id/rates', requireRoles('manager', 'operations'), validate(masterController.hotelRateSchema), masterController.addHotelRate);
router.delete('/hotels/:id/rates/:rateId', requireRoles('manager', 'operations'), masterController.removeHotelRate);
router.get('/hotels/:id/lookup-rate', requireRoles(...TOUR_READ_ALL), masterController.lookupHotelRate);

router.get('/vehicles', requireRoles(...TOUR_READ_ALL), masterController.listVehicles);
router.post('/vehicles', requireRoles('manager', 'operations'), validate(masterController.vehicleSchema), masterController.createVehicle);

router.get('/activities', requireRoles(...TOUR_READ_ALL), masterController.listActivities);
router.post('/activities', requireRoles('manager', 'operations'), validate(masterController.activitySchema), masterController.createActivity);

router.get('/customers', requireRoles(...TOUR_READ_ALL), masterController.listCustomers);
router.post('/customers', requireRoles('manager', 'sales_agent', 'operations'), masterController.createOrUpdateCustomer);

// Leads CRM & Shared WhatsApp Inbox
router.get('/leads', requireRoles('super_admin', 'manager', 'sales_agent'), leadController.listLeads);
router.post('/leads', requireRoles('manager', 'sales_agent'), validate(leadController.createLeadSchema), leadController.createLead);
router.get('/leads/:id', requireRoles('super_admin', 'manager', 'sales_agent'), leadController.getLead);
router.patch('/leads/:id', requireRoles('manager', 'sales_agent'), leadController.updateLead);
router.patch('/leads/:id/stage', requireRoles('manager', 'sales_agent'), validate(leadController.updateStageSchema), leadController.updateLeadStage);
router.post('/leads/:id/notes', requireRoles('manager', 'sales_agent'), leadController.addLeadNote);

router.get('/conversations', requireRoles('super_admin', 'manager', 'sales_agent'), leadController.listConversations);
router.get('/conversations/:id/messages', requireRoles('super_admin', 'manager', 'sales_agent'), leadController.getConversationMessages);
router.post('/conversations/:id/send', requireRoles('manager', 'sales_agent'), validate(leadController.sendMessageSchema), leadController.sendConversationMessage);
router.post('/whatsapp/simulate-inbound', requireRoles('manager', 'sales_agent'), leadController.simulateWhatsAppInquiry);

// Ready Packages, Day-Wise Itineraries & Versioned Quotations
router.get('/itineraries', requireRoles('super_admin', 'manager', 'sales_agent', 'operations'), itineraryController.listItineraries);
router.post('/itineraries', requireRoles('manager', 'sales_agent'), validate(itineraryController.createItinerarySchema), itineraryController.createItinerary);
router.get('/itineraries/:id', requireRoles('super_admin', 'manager', 'sales_agent', 'operations'), itineraryController.getItinerary);
router.patch('/itineraries/versions/:versionId', requireRoles('manager', 'sales_agent'), validate(itineraryController.saveVersionSchema), itineraryController.saveItineraryVersion);
router.post('/itineraries/versions/:versionId/send', requireRoles('manager', 'sales_agent'), itineraryController.sendQuoteToCustomer);
router.get('/itineraries/versions/:versionId/pdf', requireRoles('super_admin', 'manager', 'sales_agent', 'operations'), itineraryController.downloadQuotePdf);

// Tour Bookings & Operations (Vouchers, Passengers, Documents)
router.post('/bookings/convert/:versionId', requireRoles('manager', 'sales_agent', 'operations'), validate(bookingController.convertQuoteSchema), bookingController.convertQuoteToBooking);
router.get('/bookings', requireRoles(...TOUR_READ_ALL), bookingController.listBookings);
router.get('/bookings/:id', requireRoles(...TOUR_READ_ALL), bookingController.getBooking);
router.patch('/bookings/:id/status', requireRoles('manager', 'operations'), bookingController.updateBookingStatus);
router.post('/bookings/:id/passengers', requireRoles('manager', 'operations', 'sales_agent'), bookingController.addPassenger);
router.post('/bookings/:id/documents', requireRoles('manager', 'operations', 'sales_agent'), upload.single('document'), bookingController.uploadBookingDocument);
router.post('/bookings/:id/vouchers', requireRoles('manager', 'operations'), validate(bookingController.createVoucherSchema), bookingController.createVoucher);
router.patch('/vouchers/:voucherId', requireRoles('manager', 'operations'), bookingController.updateVoucher);
router.get('/vouchers/:voucherId/pdf', requireRoles(...TOUR_READ_ALL), bookingController.downloadVoucherPdf);

// Accounts (Manual UPI/Cash Payments, GST Invoices, Vendor Payables & Reports)
router.get('/payments', requireRoles('super_admin', 'manager', 'accounts', 'sales_agent'), financeController.listPayments);
router.post('/payments', requireRoles('manager', 'accounts', 'sales_agent'), validate(financeController.recordPaymentSchema), financeController.recordPayment);
router.get('/invoices', requireRoles('super_admin', 'manager', 'accounts', 'sales_agent'), financeController.listInvoices);
router.post('/invoices', requireRoles('manager', 'accounts', 'sales_agent'), validate(financeController.createInvoiceSchema), financeController.createInvoice);
router.get('/invoices/:invoiceId/pdf', requireRoles('super_admin', 'manager', 'accounts', 'sales_agent'), financeController.downloadInvoicePdf);
router.get('/payables', requireRoles('super_admin', 'manager', 'accounts', 'operations'), financeController.listPayables);
router.post('/payables', requireRoles('manager', 'accounts', 'operations'), financeController.createPayable);
router.post('/payables/:id/payout', requireRoles('manager', 'accounts'), validate(financeController.recordPayoutSchema), financeController.recordVendorPayout);
router.get('/reports/summary', requireRoles(...TOUR_READ_ALL), financeController.getTourDashboardAndReports);

// Feedback & Repeat Marketing
router.get('/feedback', requireRoles('super_admin', 'manager', 'sales_agent', 'operations'), publicController.listFeedback);
router.post('/feedback/:id/outreach', requireRoles('manager', 'sales_agent'), publicController.logRepeatOutreach);

module.exports = router;
