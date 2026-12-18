const { z } = require('zod');
const TourLead = require('../../models/tour/TourLead');
const TourConversation = require('../../models/tour/TourConversation');
const TourMessage = require('../../models/tour/TourMessage');
const TourItinerary = require('../../models/tour/TourItinerary');
const ApiError = require('../../utils/ApiError');
const { logAudit } = require('../../services/auditService');
const { createNotification } = require('../../services/notificationService');
const {
  normalizePhone,
  generateBusinessCode,
  upsertCustomerByPhone,
  pickNextSalesAgent,
} = require('../../services/tour/leadRoutingService');
const {
  parsePrefilledInquiry,
  isWindowOpen,
  ingestInboundMessage,
  sendOutboundMessage,
} = require('../../services/tour/whatsappAdapter');

const createLeadSchema = z.object({
  name: z.string().trim().min(2),
  phone: z.string().trim().min(6),
  email: z.string().trim().optional().default(''),
  source: z.enum(['whatsapp', 'website', 'call', 'walkin', 'referral', 'ads']).default('whatsapp'),
  selectedPackageId: z.string().optional().nullable(),
  destinationInterest: z.string().trim().optional().default(''),
  nights: z.coerce.number().int().min(0).optional().default(0),
  days: z.coerce.number().int().min(0).optional().default(0),
  travelStartDate: z.string().optional().nullable(),
  paxAdults: z.coerce.number().int().min(1).optional().default(2),
  paxChildren: z.coerce.number().int().min(0).optional().default(0),
  budget: z.coerce.number().min(0).optional().default(0),
  rawInquiryText: z.string().trim().optional().default(''),
  assignedTo: z.string().optional().nullable(),
  nextFollowUpAt: z.string().optional().nullable(),
});

const updateStageSchema = z.object({
  stage: z.enum([
    'new',
    'contacted',
    'requirement_collected',
    'itinerary_sent',
    'negotiation',
    'booked',
    'lost',
  ]),
  lostReason: z.string().trim().optional().default(''),
});

const sendMessageSchema = z.object({
  body: z.string().trim().optional().default(''),
  messageType: z.enum(['text', 'template', 'image', 'document']).default('text'),
  templateName: z.string().trim().optional().default(''),
  mediaUrl: z.string().trim().optional().default(''),
});

async function listLeads(req, res, next) {
  try {
    const { stage, source, assignedTo, search, page = 1, limit = 50 } = req.query;
    const filter = {};
    if (stage) filter.stage = stage;
    if (source) filter.source = source;
    if (assignedTo) filter.assignedTo = assignedTo;
    if (req.user.role === 'sales_agent' && !req.query.all) {
      filter.assignedTo = req.user._id;
    }
    if (search) {
      const rx = new RegExp(search.trim(), 'i');
      filter.$or = [{ leadCode: rx }, { name: rx }, { phone: rx }, { packageLabel: rx }, { destinationInterest: rx }];
    }

    const pageNum = Math.max(1, Number(page) || 1);
    const pageLimit = Math.min(100, Math.max(1, Number(limit) || 50));

    const [items, total] = await Promise.all([
      TourLead.find(filter)
        .populate('assignedTo', 'name employeeCode')
        .populate('selectedPackageId', 'code title nights daysCount startingPricePerPerson')
        .sort({ createdAt: -1 })
        .skip((pageNum - 1) * pageLimit)
        .limit(pageLimit),
      TourLead.countDocuments(filter),
    ]);

    const leadIds = items.map((l) => l._id);
    const quoteDocs = leadIds.length
      ? await TourItinerary.find({ leadId: { $in: leadIds }, isTemplate: false })
          .populate('activeVersionId')
          .sort({ createdAt: -1 })
      : [];

    const quoteByLead = new Map();
    for (const q of quoteDocs) {
      const lid = q.leadId?.toString();
      if (lid && !quoteByLead.has(lid)) {
        quoteByLead.set(lid, q);
      }
    }

    const enrichedItems = items.map((l) => ({
      ...l.toObject(),
      latestItinerary: quoteByLead.get(l._id.toString()) || null,
    }));

    res.json({ success: true, data: { items: enrichedItems, total, page: pageNum, limit: pageLimit } });
  } catch (err) {
    next(err);
  }
}

async function createLead(req, res, next) {
  try {
    const cleanPhone = normalizePhone(req.body.phone);
    const { customer } = await upsertCustomerByPhone({
      name: req.body.name,
      phone: cleanPhone,
      email: req.body.email,
      actorId: req.user._id,
    });

    // Duplicate phone check against open leads
    const existingOpen = await TourLead.findOne({
      phone: cleanPhone,
      stage: { $nin: ['booked', 'lost'] },
    }).populate('assignedTo', 'name employeeCode');

    if (existingOpen && req.body.rawInquiryText) {
      existingOpen.notes.push({
        text: `Repeat inquiry (${req.body.source}): ${req.body.rawInquiryText}`,
        addedBy: req.user._id,
      });
      await existingOpen.save();
      return res.json({
        success: true,
        data: existingOpen,
        duplicateMerged: true,
        message: `Merged with existing active lead ${existingOpen.leadCode}`,
      });
    }

    let pkg = null;
    if (req.body.selectedPackageId) {
      pkg = await TourItinerary.findById(req.body.selectedPackageId);
    } else if (req.body.rawInquiryText) {
      const parsed = await parsePrefilledInquiry(req.body.rawInquiryText);
      pkg = parsed.matchedPackage;
    }

    let assignedUserId = req.body.assignedTo || null;
    if (!assignedUserId) {
      const nextAgent = await pickNextSalesAgent();
      assignedUserId = nextAgent?._id || req.user._id;
    }

    const lead = await TourLead.create({
      leadCode: generateBusinessCode('LD'),
      customerId: customer._id,
      name: req.body.name,
      phone: cleanPhone,
      email: req.body.email,
      source: req.body.source,
      stage: 'new',
      selectedPackageId: pkg?._id || null,
      packageLabel: pkg ? `${pkg.title} (${pkg.code})` : '',
      destinationInterest: req.body.destinationInterest || pkg?.title || '',
      nights: req.body.nights || pkg?.nights || 0,
      days: req.body.days || pkg?.daysCount || 0,
      travelStartDate: req.body.travelStartDate ? new Date(req.body.travelStartDate) : null,
      paxAdults: req.body.paxAdults,
      paxChildren: req.body.paxChildren,
      budget: req.body.budget,
      rawInquiryText: req.body.rawInquiryText,
      assignedTo: assignedUserId,
      nextFollowUpAt: req.body.nextFollowUpAt ? new Date(req.body.nextFollowUpAt) : null,
      activities: [
        {
          type: 'lead_created',
          summary: `${req.user.name} created lead (${req.body.source})`,
          actorId: req.user._id,
        },
      ],
      createdBy: req.user._id,
    });

    // Ensure conversation entry exists so agent can chat or log templates
    await TourConversation.findOneAndUpdate(
      { waPhone: cleanPhone },
      {
        $setOnInsert: {
          leadId: lead._id,
          customerId: customer._id,
          waPhone: cleanPhone,
          assignedAgentId: assignedUserId,
          status: 'open',
          lastMessagePreview: req.body.rawInquiryText || `Lead ${lead.leadCode} created`,
        },
      },
      { upsert: true, new: true }
    );

    await createNotification({
      recipientId: assignedUserId,
      type: 'tour_lead_assigned',
      title: `Lead Assigned: ${lead.name}`,
      message: `${lead.packageLabel || lead.destinationInterest || 'New Tour Inquiry'} (${cleanPhone})`,
      entityType: 'TourLead',
      entityId: lead._id,
    });

    res.status(201).json({ success: true, data: lead });
  } catch (err) {
    next(err);
  }
}

async function getLead(req, res, next) {
  try {
    const lead = await TourLead.findById(req.params.id)
      .populate('customerId')
      .populate('assignedTo', 'name employeeCode email mobile')
      .populate('selectedPackageId', 'code title nights daysCount packageCategory startingPricePerPerson')
      .populate('notes.addedBy', 'name employeeCode')
      .populate('activities.actorId', 'name employeeCode');
    if (!lead) throw new ApiError(404, 'Tour lead not found');

    const [itineraries, conversation] = await Promise.all([
      TourItinerary.find({ leadId: lead._id })
        .populate('activeVersionId')
        .sort({ createdAt: -1 }),
      TourConversation.findOne({ leadId: lead._id }),
    ]);

    res.json({ success: true, data: { lead, itineraries, conversation } });
  } catch (err) {
    next(err);
  }
}

async function updateLead(req, res, next) {
  try {
    const lead = await TourLead.findById(req.params.id);
    if (!lead) throw new ApiError(404, 'Tour lead not found');

    const allowed = [
      'name',
      'email',
      'selectedPackageId',
      'destinationInterest',
      'nights',
      'days',
      'paxAdults',
      'paxChildren',
      'budget',
      'assignedTo',
      'followUpNote',
    ];
    for (const key of allowed) {
      if (req.body[key] !== undefined) lead[key] = req.body[key];
    }
    if (req.body.travelStartDate !== undefined) {
      lead.travelStartDate = req.body.travelStartDate ? new Date(req.body.travelStartDate) : null;
    }
    if (req.body.nextFollowUpAt !== undefined) {
      lead.nextFollowUpAt = req.body.nextFollowUpAt ? new Date(req.body.nextFollowUpAt) : null;
    }
    if (req.body.selectedPackageId) {
      const pkg = await TourItinerary.findById(req.body.selectedPackageId);
      if (pkg) {
        lead.packageLabel = `${pkg.title} (${pkg.code})`;
        if (!req.body.nights) lead.nights = pkg.nights;
        if (!req.body.days) lead.days = pkg.daysCount;
      }
    }

    lead.activities.push({
      type: 'lead_updated',
      summary: `${req.user.name} updated lead details`,
      actorId: req.user._id,
    });
    await lead.save();

    if (req.body.assignedTo) {
      await TourConversation.findOneAndUpdate(
        { leadId: lead._id },
        { assignedAgentId: req.body.assignedTo }
      );
    }

    res.json({ success: true, data: lead });
  } catch (err) {
    next(err);
  }
}

async function updateLeadStage(req, res, next) {
  try {
    const lead = await TourLead.findById(req.params.id);
    if (!lead) throw new ApiError(404, 'Tour lead not found');

    if (req.body.stage === 'lost' && !req.body.lostReason) {
      throw new ApiError(400, 'Lost reason is required when marking a lead as Lost');
    }

    const prev = lead.stage;
    lead.stage = req.body.stage;
    if (req.body.lostReason) lead.lostReason = req.body.lostReason;
    lead.activities.push({
      type: 'stage_change',
      summary: `${req.user.name} moved stage ${prev} -> ${lead.stage}${
        lead.lostReason && lead.stage === 'lost' ? ` (${lead.lostReason})` : ''
      }`,
      actorId: req.user._id,
    });
    await lead.save();

    await logAudit({
      actor: req.user,
      action: 'TOUR_LEAD_STAGE',
      entityType: 'TourLead',
      entityId: lead._id,
      summary: `${lead.leadCode} stage ${prev} -> ${lead.stage}`,
      ipAddress: req.ip,
    });

    res.json({ success: true, data: lead });
  } catch (err) {
    next(err);
  }
}

async function addLeadNote(req, res, next) {
  try {
    const text = req.body.text?.trim();
    if (!text) throw new ApiError(400, 'Note text is required');
    const lead = await TourLead.findById(req.params.id);
    if (!lead) throw new ApiError(404, 'Tour lead not found');

    lead.notes.push({ text, addedBy: req.user._id });
    lead.activities.push({
      type: 'note_added',
      summary: `${req.user.name} added a note`,
      actorId: req.user._id,
    });
    await lead.save();
    res.json({ success: true, data: lead });
  } catch (err) {
    next(err);
  }
}

// Shared WhatsApp Inbox
async function listConversations(req, res, next) {
  try {
    const filter = {};
    if (req.user.role === 'sales_agent' && !req.query.all) {
      filter.assignedAgentId = req.user._id;
    }
    const items = await TourConversation.find(filter)
      .populate({
        path: 'leadId',
        select: 'leadCode name phone stage packageLabel nights days paxAdults destinationInterest selectedPackageId',
      })
      .populate('assignedAgentId', 'name employeeCode')
      .sort({ lastMessageAt: -1 })
      .limit(100);

    const enriched = items.map((c) => ({
      ...c.toObject(),
      windowOpen: isWindowOpen(c),
    }));
    res.json({ success: true, data: enriched });
  } catch (err) {
    next(err);
  }
}

async function getConversationMessages(req, res, next) {
  try {
    const conv = await TourConversation.findById(req.params.id)
      .populate('leadId')
      .populate('assignedAgentId', 'name employeeCode');
    if (!conv) throw new ApiError(404, 'Conversation not found');

    if (conv.unreadCount > 0) {
      conv.unreadCount = 0;
      await conv.save();
    }

    const messages = await TourMessage.find({ conversationId: conv._id })
      .populate('sentBy', 'name employeeCode')
      .sort({ createdAt: 1 });

    res.json({
      success: true,
      data: {
        conversation: { ...conv.toObject(), windowOpen: isWindowOpen(conv) },
        messages,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function sendConversationMessage(req, res, next) {
  try {
    const conv = await TourConversation.findById(req.params.id);
    if (!conv) throw new ApiError(404, 'Conversation not found');

    const msg = await sendOutboundMessage({
      conversation: conv,
      body: req.body.body,
      messageType: req.body.messageType,
      templateName: req.body.templateName,
      mediaUrl: req.body.mediaUrl,
      actor: req.user,
    });
    res.status(201).json({ success: true, data: msg });
  } catch (err) {
    next(err);
  }
}

async function simulateWhatsAppInquiry(req, res, next) {
  try {
    const { phone, name, message } = req.body;
    if (!phone || !message) throw new ApiError(400, 'Phone and message text are required');
    const result = await ingestInboundMessage({
      phone,
      name,
      rawText: message,
    });
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createLeadSchema,
  updateStageSchema,
  sendMessageSchema,
  listLeads,
  createLead,
  getLead,
  updateLead,
  updateLeadStage,
  addLeadNote,
  listConversations,
  getConversationMessages,
  sendConversationMessage,
  simulateWhatsAppInquiry,
};
