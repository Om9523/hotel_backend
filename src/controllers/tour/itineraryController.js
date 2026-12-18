const crypto = require('crypto');
const { z } = require('zod');
const TourItinerary = require('../../models/tour/TourItinerary');
const TourItineraryVersion = require('../../models/tour/TourItineraryVersion');
const TourLead = require('../../models/tour/TourLead');
const TourConversation = require('../../models/tour/TourConversation');
const TourSetting = require('../../models/tour/TourSetting');
const ApiError = require('../../utils/ApiError');
const { logAudit } = require('../../services/auditService');
const {
  generateBusinessCode,
  normalizePhone,
  upsertCustomerByPhone,
  pickNextSalesAgent,
} = require('../../services/tour/leadRoutingService');
const { calculateVersionPricing } = require('../../services/tour/pricingService');
const { generateQuotePDF } = require('../../services/tour/tourPdfService');
const { sendOutboundMessage, isWindowOpen } = require('../../services/tour/whatsappAdapter');

const itineraryItemInputSchema = z.object({
  sortOrder: z.coerce.number().optional(),
  itemType: z.enum(['hotel', 'vehicle', 'activity', 'meal', 'other']),
  masterRefId: z.string().optional().nullable(),
  vendorId: z.string().optional().nullable(),
  title: z.string().trim().min(1),
  description: z.string().trim().optional().default(''),
  roomCategory: z.string().trim().optional().default(''),
  mealPlan: z.string().trim().optional().default(''),
  pricingBasis: z.enum(['per_person', 'per_group']).optional().default('per_group'),
  quantity: z.coerce.number().min(1).optional().default(1),
  unitCost: z.coerce.number().min(0).optional().default(0),
  notes: z.string().trim().optional().default(''),
});

const itineraryDayInputSchema = z.object({
  dayNumber: z.coerce.number().int().min(1),
  title: z.string().trim().min(1),
  destinationId: z.string().optional().nullable(),
  summary: z.string().trim().optional().default(''),
  mealsIncluded: z.string().trim().optional().default('Breakfast & Dinner'),
  items: z.array(itineraryItemInputSchema).optional().default([]),
});

const createItinerarySchema = z.object({
  title: z.string().trim().min(2),
  code: z.string().trim().optional(),
  isTemplate: z.boolean().optional().default(false),
  templateId: z.string().optional().nullable(),
  leadId: z.string().optional().nullable(),
  clientName: z.string().trim().optional().default(''),
  clientPhone: z.string().trim().optional().default(''),
  destinationIds: z.array(z.string()).optional().default([]),
  nights: z.coerce.number().int().min(1).optional(),
  daysCount: z.coerce.number().int().min(1).optional(),
  packageCategory: z
    .enum(['Standard', 'Deluxe', 'Luxury', 'Honeymoon', 'Family', 'Adventure', 'Pilgrimage'])
    .optional()
    .default('Deluxe'),
  highlights: z.string().trim().optional().default(''),
  paxAdults: z.coerce.number().int().min(1).optional().default(2),
  paxChildren: z.coerce.number().int().min(0).optional().default(0),
  pricingMode: z.enum(['per_person', 'per_group']).optional().default('per_person'),
  travelStartDate: z.string().optional().nullable(),
  days: z.array(itineraryDayInputSchema).optional(),
});

const saveVersionSchema = z.object({
  createNewVersion: z.boolean().optional().default(false),
  title: z.string().trim().min(2).optional(),
  nights: z.coerce.number().int().min(1).optional(),
  daysCount: z.coerce.number().int().min(1).optional(),
  validTill: z.string().optional().nullable(),
  travelStartDate: z.string().optional().nullable(),
  pricingMode: z.enum(['per_person', 'per_group']).optional(),
  paxAdults: z.coerce.number().int().min(1).optional(),
  paxChildren: z.coerce.number().int().min(0).optional(),
  days: z.array(itineraryDayInputSchema).optional(),
  markupType: z.enum(['percent', 'flat']).optional(),
  markupValue: z.coerce.number().min(0).optional(),
  discountAmount: z.coerce.number().min(0).optional(),
  gstPercent: z.coerce.number().min(0).max(28).optional(),
  inclusions: z.array(z.string().trim()).optional(),
  exclusions: z.array(z.string().trim()).optional(),
  terms: z.string().optional(),
  cancellationPolicy: z.string().optional(),
});

async function listItineraries(req, res, next) {
  try {
    const filter = {};
    if (req.query.isTemplate !== undefined) {
      filter.isTemplate = req.query.isTemplate === 'true';
    }
    if (req.query.leadId) filter.leadId = req.query.leadId;
    if (req.query.search) {
      const rx = new RegExp(req.query.search.trim(), 'i');
      filter.$or = [{ code: rx }, { title: rx }, { highlights: rx }];
    }

    const items = await TourItinerary.find(filter)
      .populate('destinationIds', 'name state')
      .populate('leadId', 'leadCode name phone stage')
      .populate('activeVersionId')
      .sort({ isTemplate: -1, createdAt: -1 });

    res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
}

async function getItinerary(req, res, next) {
  try {
    const itinerary = await TourItinerary.findById(req.params.id)
      .populate('destinationIds', 'name state')
      .populate('leadId', 'leadCode name phone stage paxAdults paxChildren travelStartDate');
    if (!itinerary) throw new ApiError(404, 'Itinerary not found');

    const versions = await TourItineraryVersion.find({ itineraryId: itinerary._id }).sort({
      versionNumber: -1,
    });
    res.json({ success: true, data: { itinerary, versions } });
  } catch (err) {
    next(err);
  }
}

/**
 * Create a new Package Template OR clone a Template/build Custom Quote for a Lead.
 */
async function createItinerary(req, res, next) {
  try {
    const settings = await TourSetting.getConfig();
    let baseDays = req.body.days || [];
    let templateItinerary = null;
    let templateVersion = null;

    if (req.body.templateId) {
      templateItinerary = await TourItinerary.findById(req.body.templateId);
      if (!templateItinerary) throw new ApiError(404, 'Package template not found');
      if (templateItinerary.activeVersionId) {
        templateVersion = await TourItineraryVersion.findById(templateItinerary.activeVersionId);
        if (templateVersion && baseDays.length === 0) {
          baseDays = templateVersion.days.map((d) => d.toObject());
        }
      }
    }

    let lead = null;
    if (req.body.leadId) {
      lead = await TourLead.findById(req.body.leadId);
      if (!lead) throw new ApiError(404, 'Lead not found');
    }

    const nights =
      req.body.nights ??
      lead?.nights ??
      templateItinerary?.nights ??
      (req.body.daysCount ? Math.max(1, req.body.daysCount - 1) : 3);
    const daysCount =
      req.body.daysCount ??
      lead?.days ??
      templateItinerary?.daysCount ??
      nights + 1;

    // If leadId wasn't selected but clientName & clientPhone were entered in New Quote modal, auto-create/link Lead
    if (!req.body.isTemplate && !lead && req.body.clientName && req.body.clientPhone) {
      const cleanPhone = normalizePhone(req.body.clientPhone);
      const { customer } = await upsertCustomerByPhone({
        name: req.body.clientName,
        phone: cleanPhone,
        actorId: req.user._id,
      });
      lead = await TourLead.findOne({
        phone: cleanPhone,
        stage: { $nin: ['booked', 'lost'] },
      });
      if (!lead) {
        const assignedAgent = await pickNextSalesAgent();
        lead = await TourLead.create({
          leadCode: generateBusinessCode('LD'),
          customerId: customer._id,
          name: req.body.clientName,
          phone: cleanPhone,
          source: 'call',
          stage: 'new',
          selectedPackageId: templateItinerary?._id || null,
          packageLabel: templateItinerary ? `${templateItinerary.title} (${templateItinerary.code})` : '',
          destinationInterest: req.body.title || templateItinerary?.title || '',
          nights,
          days: daysCount,
          paxAdults: req.body.paxAdults || 2,
          paxChildren: req.body.paxChildren || 0,
          assignedTo: assignedAgent?._id || req.user._id,
          activities: [
            {
              type: 'lead_created',
              summary: `${req.user.name} created lead during quote creation`,
              actorId: req.user._id,
            },
          ],
          createdBy: req.user._id,
        });
      }
    }

    if (baseDays.length === 0) {
      baseDays = Array.from({ length: daysCount }, (_, i) => ({
        dayNumber: i + 1,
        title: `Day ${i + 1}`,
        summary: '',
        mealsIncluded: i === 0 ? 'Dinner' : i === daysCount - 1 ? 'Breakfast' : 'Breakfast & Dinner',
        items: [],
      }));
    } else if (baseDays.length < daysCount) {
      while (baseDays.length < daysCount) {
        const dayNum = baseDays.length + 1;
        baseDays.push({
          dayNumber: dayNum,
          title: `Day ${dayNum}`,
          summary: '',
          mealsIncluded: dayNum === daysCount ? 'Breakfast' : 'Breakfast & Dinner',
          items: [],
        });
      }
    } else if (baseDays.length > daysCount) {
      baseDays = baseDays.slice(0, daysCount);
    }

    const paxAdults = req.body.paxAdults || lead?.paxAdults || 2;
    const paxChildren = req.body.paxChildren ?? lead?.paxChildren ?? 0;

    const pricing = calculateVersionPricing({
      days: baseDays,
      paxAdults,
      paxChildren,
      pricingMode: req.body.pricingMode || templateVersion?.pricingMode || 'per_person',
      markupType: templateVersion?.markupType || 'percent',
      markupValue: templateVersion?.markupValue ?? settings.defaultMarkupPercent,
      gstPercent: templateVersion?.gstPercent ?? settings.defaultGstPercent,
    });

    const code =
      req.body.code?.toUpperCase() ||
      (req.body.isTemplate ? `PKG-${Date.now().toString().slice(-5)}` : generateBusinessCode('QT'));

    const itinerary = await TourItinerary.create({
      code,
      isTemplate: req.body.isTemplate,
      title: req.body.title || templateItinerary?.title || 'Custom Tour Plan',
      destinationIds:
        req.body.destinationIds?.length > 0
          ? req.body.destinationIds
          : templateItinerary?.destinationIds || [],
      nights,
      daysCount,
      packageCategory: req.body.packageCategory || templateItinerary?.packageCategory || 'Deluxe',
      startingPricePerPerson: pricing.sellingPricePerPerson,
      highlights: req.body.highlights || templateItinerary?.highlights || '',
      leadId: lead?._id || null,
      customerId: lead?.customerId || null,
      createdBy: req.user._id,
    });

    const advAmt = Math.round(pricing.sellingPriceTotal * 0.3);
    const version = await TourItineraryVersion.create({
      itineraryId: itinerary._id,
      versionNumber: 1,
      shareToken: crypto.randomBytes(10).toString('hex'),
      status: 'draft',
      validTill: new Date(Date.now() + 7 * 86400000),
      travelStartDate: req.body.travelStartDate
        ? new Date(req.body.travelStartDate)
        : lead?.travelStartDate || null,
      pricingMode: req.body.pricingMode || 'per_person',
      paxAdults,
      paxChildren,
      ...pricing,
      markupType: templateVersion?.markupType || 'percent',
      markupValue: templateVersion?.markupValue ?? settings.defaultMarkupPercent,
      inclusions: templateVersion?.inclusions?.length ? templateVersion.inclusions : settings.defaultInclusions,
      exclusions: templateVersion?.exclusions?.length ? templateVersion.exclusions : settings.defaultExclusions,
      terms: templateVersion?.terms || settings.defaultTerms,
      cancellationPolicy: templateVersion?.cancellationPolicy || settings.defaultCancellationPolicy,
      paymentSchedule: [
        { label: 'Booking Advance (30%)', percentage: 30, amount: advAmt, dueDescription: 'On confirmation' },
        { label: 'Balance Before Travel (70%)', percentage: 70, amount: pricing.sellingPriceTotal - advAmt, dueDescription: '7 days before travel' },
      ],
      createdBy: req.user._id,
    });

    itinerary.activeVersionId = version._id;
    await itinerary.save();

    res.status(201).json({ success: true, data: { itinerary, version } });
  } catch (err) {
    next(err);
  }
}

/**
 * Save edits to an active draft version OR clone into a new version (V2, V3...).
 */
async function saveItineraryVersion(req, res, next) {
  try {
    const current = await TourItineraryVersion.findById(req.params.versionId);
    if (!current) throw new ApiError(404, 'Itinerary version not found');

    const itinerary = await TourItinerary.findById(current.itineraryId);
    const settings = await TourSetting.getConfig();

    const mustClone = req.body.createNewVersion || current.status !== 'draft';
    const nextDays = req.body.days ?? current.days.map((d) => d.toObject());
    const paxAdults = req.body.paxAdults ?? current.paxAdults;
    const paxChildren = req.body.paxChildren ?? current.paxChildren;
    const pricingMode = req.body.pricingMode ?? current.pricingMode;
    const markupType = req.body.markupType ?? current.markupType;
    const markupValue = req.body.markupValue ?? current.markupValue;
    const discountAmount = req.body.discountAmount ?? current.discountAmount;
    const gstPercent = req.body.gstPercent ?? current.gstPercent ?? settings.defaultGstPercent;

    const pricing = calculateVersionPricing({
      days: nextDays,
      paxAdults,
      paxChildren,
      pricingMode,
      markupType,
      markupValue,
      discountAmount,
      gstPercent,
    });

    const advAmt = Math.round(pricing.sellingPriceTotal * 0.3);
    const paymentSchedule = [
      { label: 'Booking Advance (30%)', percentage: 30, amount: advAmt, dueDescription: 'On confirmation' },
      { label: 'Balance Before Travel (70%)', percentage: 70, amount: pricing.sellingPriceTotal - advAmt, dueDescription: '7 days before travel' },
    ];

    let savedVersion;
    if (mustClone) {
      const latest = await TourItineraryVersion.findOne({ itineraryId: itinerary._id }).sort({
        versionNumber: -1,
      });
      savedVersion = await TourItineraryVersion.create({
        itineraryId: itinerary._id,
        versionNumber: (latest?.versionNumber || current.versionNumber) + 1,
        shareToken: crypto.randomBytes(10).toString('hex'),
        status: 'draft',
        validTill: req.body.validTill ? new Date(req.body.validTill) : current.validTill,
        travelStartDate: req.body.travelStartDate
          ? new Date(req.body.travelStartDate)
          : current.travelStartDate,
        pricingMode,
        paxAdults,
        paxChildren,
        ...pricing,
        markupType,
        markupValue,
        inclusions: req.body.inclusions ?? current.inclusions,
        exclusions: req.body.exclusions ?? current.exclusions,
        terms: req.body.terms ?? current.terms,
        cancellationPolicy: req.body.cancellationPolicy ?? current.cancellationPolicy,
        paymentSchedule,
        createdBy: req.user._id,
      });
      itinerary.activeVersionId = savedVersion._id;
    } else {
      Object.assign(current, {
        ...pricing,
        pricingMode,
        paxAdults,
        paxChildren,
        markupType,
        markupValue,
        validTill: req.body.validTill ? new Date(req.body.validTill) : current.validTill,
        travelStartDate: req.body.travelStartDate
          ? new Date(req.body.travelStartDate)
          : current.travelStartDate,
        inclusions: req.body.inclusions ?? current.inclusions,
        exclusions: req.body.exclusions ?? current.exclusions,
        terms: req.body.terms ?? current.terms,
        cancellationPolicy: req.body.cancellationPolicy ?? current.cancellationPolicy,
        paymentSchedule,
      });
      savedVersion = await current.save();
    }

    if (req.body.title) itinerary.title = req.body.title;
    itinerary.startingPricePerPerson = pricing.sellingPricePerPerson;
    itinerary.daysCount = req.body.daysCount ?? pricing.days.length;
    itinerary.nights = req.body.nights ?? Math.max(1, itinerary.daysCount - 1);
    await itinerary.save();

    res.json({ success: true, data: savedVersion, clonedNewVersion: mustClone });
  } catch (err) {
    next(err);
  }
}

async function sendQuoteToCustomer(req, res, next) {
  try {
    const version = await TourItineraryVersion.findById(req.params.versionId);
    if (!version) throw new ApiError(404, 'Quote version not found');
    const itinerary = await TourItinerary.findById(version.itineraryId);

    if (version.status === 'draft') {
      version.status = 'sent';
      version.sentAt = new Date();
      await version.save();
    }

    let whatsappDispatched = false;
    if (itinerary?.leadId) {
      const lead = await TourLead.findById(itinerary.leadId);
      if (lead) {
        if (['new', 'contacted', 'requirement_collected'].includes(lead.stage)) {
          lead.stage = 'itinerary_sent';
        }
        lead.activities.push({
          type: 'quote_sent',
          summary: `${req.user.name} sent Quote V${version.versionNumber} (₹${version.sellingPriceTotal.toLocaleString('en-IN')})`,
          actorId: req.user._id,
        });
        await lead.save();

        if (req.body.sendWhatsApp) {
          const conv = await TourConversation.findOne({ leadId: lead._id });
          if (conv && isWindowOpen(conv)) {
            const clientBase = process.env.CLIENT_URL || 'http://localhost:3000';
            await sendOutboundMessage({
              conversation: conv,
              body: `Namaste ${lead.name}, here is your customized ${itinerary.title} quotation (V${version.versionNumber}) from Sharma Tours & Travels. Total: INR ${version.sellingPriceTotal.toLocaleString('en-IN')}. View & approve online: ${clientBase}/quote/${version.shareToken}`,
              messageType: 'text',
              actor: req.user,
            });
            whatsappDispatched = true;
          }
        }
      }
    }

    await logAudit({
      actor: req.user,
      action: 'TOUR_QUOTE_SENT',
      entityType: 'TourItineraryVersion',
      entityId: version._id,
      summary: `${req.user.name} marked Quote V${version.versionNumber} (${itinerary?.code}) as sent`,
      ipAddress: req.ip,
    });

    res.json({ success: true, data: version, whatsappDispatched });
  } catch (err) {
    next(err);
  }
}

async function downloadQuotePdf(req, res, next) {
  try {
    const version = await TourItineraryVersion.findById(req.params.versionId);
    if (!version) throw new ApiError(404, 'Quote version not found');
    const itinerary = await TourItinerary.findById(version.itineraryId);
    const settings = await TourSetting.getConfig();

    const buffer = await generateQuotePDF(itinerary, version, settings);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Quote-${itinerary.code}-V${version.versionNumber}.pdf"`
    );
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createItinerarySchema,
  saveVersionSchema,
  listItineraries,
  getItinerary,
  createItinerary,
  saveItineraryVersion,
  sendQuoteToCustomer,
  downloadQuotePdf,
};
