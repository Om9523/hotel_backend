const TourItinerary = require('../../models/tour/TourItinerary');
const TourItineraryVersion = require('../../models/tour/TourItineraryVersion');
const TourLead = require('../../models/tour/TourLead');
const TourFeedback = require('../../models/tour/TourFeedback');
const TourSetting = require('../../models/tour/TourSetting');
const ApiError = require('../../utils/ApiError');
const { createNotification } = require('../../services/notificationService');
const { toCustomerQuoteView } = require('../../services/tour/pricingService');
const { generateQuotePDF } = require('../../services/tour/tourPdfService');

async function getPublicQuote(req, res, next) {
  try {
    const version = await TourItineraryVersion.findOne({ shareToken: req.params.token }).populate(
      'days.destinationId',
      'name state'
    );
    if (!version) throw new ApiError(404, 'Quotation link is invalid or expired');

    const [itinerary, settings] = await Promise.all([
      TourItinerary.findById(version.itineraryId),
      TourSetting.getConfig(),
    ]);
    if (!itinerary) throw new ApiError(404, 'Itinerary not found');

    // Mark first customer open as "viewed" and notify Sales Agent
    if (version.status === 'sent' && !version.viewedAt) {
      version.status = 'viewed';
      version.viewedAt = new Date();
      await version.save();

      if (itinerary.leadId) {
        const lead = await TourLead.findById(itinerary.leadId);
        if (lead) {
          lead.activities.push({
            type: 'quote_viewed',
            summary: `Customer viewed Quote V${version.versionNumber}`,
          });
          await lead.save();

          await createNotification({
            recipientId: lead.assignedTo || null,
            targetRole: lead.assignedTo ? null : 'sales_agent',
            type: 'tour_quote_viewed',
            title: `Quote Viewed: ${lead.name}`,
            message: `${lead.name} just opened ${itinerary.title} (V${version.versionNumber}).`,
            entityType: 'TourLead',
            entityId: lead._id,
          });
        }
      }
    }

    res.json({ success: true, data: toCustomerQuoteView(itinerary, version, settings) });
  } catch (err) {
    next(err);
  }
}

async function respondToPublicQuote(req, res, next) {
  try {
    const { action, comment = '' } = req.body;
    if (!['accept', 'reject'].includes(action)) {
      throw new ApiError(400, 'Action must be accept or reject');
    }

    const version = await TourItineraryVersion.findOne({ shareToken: req.params.token });
    if (!version) throw new ApiError(404, 'Quotation link not found');

    const itinerary = await TourItinerary.findById(version.itineraryId);
    version.status = action === 'accept' ? 'accepted' : 'rejected';
    version.respondedAt = new Date();
    version.customerComment = comment;
    await version.save();

    if (itinerary?.leadId) {
      const lead = await TourLead.findById(itinerary.leadId);
      if (lead) {
        lead.activities.push({
          type: `quote_${version.status}`,
          summary: `Customer ${version.status} Quote V${version.versionNumber}${comment ? `: ${comment}` : ''}`,
        });
        await lead.save();

        await createNotification({
          recipientId: lead.assignedTo || null,
          targetRole: 'manager',
          type: 'tour_quote_accepted',
          title: `Quote ${version.status.toUpperCase()}: ${lead.name}`,
          message: `${lead.name} ${version.status} ${itinerary.title} (V${version.versionNumber}).`,
          entityType: 'TourLead',
          entityId: lead._id,
        });
      }
    }

    res.json({ success: true, data: { status: version.status } });
  } catch (err) {
    next(err);
  }
}

async function downloadPublicQuotePdf(req, res, next) {
  try {
    const version = await TourItineraryVersion.findOne({ shareToken: req.params.token });
    if (!version) throw new ApiError(404, 'Quotation not found');
    const [itinerary, settings] = await Promise.all([
      TourItinerary.findById(version.itineraryId),
      TourSetting.getConfig(),
    ]);
    const buffer = await generateQuotePDF(itinerary, version, settings);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="VionHolidays-${itinerary.code}-V${version.versionNumber}.pdf"`
    );
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}

// Public & Admin Feedback
async function getPublicFeedback(req, res, next) {
  try {
    const fb = await TourFeedback.findOne({ token: req.params.token })
      .populate('bookingId', 'bookingNumber title travelStartDate travelEndDate')
      .populate('customerId', 'name');
    if (!fb) throw new ApiError(404, 'Feedback link not found');
    res.json({ success: true, data: fb });
  } catch (err) {
    next(err);
  }
}

async function submitPublicFeedback(req, res, next) {
  try {
    const fb = await TourFeedback.findOne({ token: req.params.token });
    if (!fb) throw new ApiError(404, 'Feedback link not found');

    fb.rating = Math.min(5, Math.max(1, Number(req.body.rating) || 5));
    fb.hotelRating = req.body.hotelRating ? Number(req.body.hotelRating) : fb.rating;
    fb.transportRating = req.body.transportRating ? Number(req.body.transportRating) : fb.rating;
    fb.comments = String(req.body.comments || '').trim();
    fb.wouldRecommend = req.body.wouldRecommend !== false;
    fb.submittedAt = new Date();
    await fb.save();

    res.json({ success: true, data: fb });
  } catch (err) {
    next(err);
  }
}

async function listFeedback(req, res, next) {
  try {
    const items = await TourFeedback.find()
      .populate('bookingId', 'bookingNumber title travelEndDate')
      .populate('customerId', 'name phone email')
      .sort({ createdAt: -1 })
      .limit(100);
    res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
}

async function logRepeatOutreach(req, res, next) {
  try {
    const fb = await TourFeedback.findById(req.params.id);
    if (!fb) throw new ApiError(404, 'Feedback record not found');
    fb.outreachCount += 1;
    fb.lastOutreachAt = new Date();
    fb.lastOutreachNote = req.body.note || 'Sent seasonal package offer';
    if (req.body.tags) fb.repeatInterestTags = req.body.tags;
    await fb.save();
    res.json({ success: true, data: fb });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getPublicQuote,
  respondToPublicQuote,
  downloadPublicQuotePdf,
  getPublicFeedback,
  submitPublicFeedback,
  listFeedback,
  logRepeatOutreach,
};
