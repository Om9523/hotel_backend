const TourItinerary = require('../../models/tour/TourItinerary');
const TourLead = require('../../models/tour/TourLead');
const TourConversation = require('../../models/tour/TourConversation');
const TourMessage = require('../../models/tour/TourMessage');
const TourSetting = require('../../models/tour/TourSetting');
const ApiError = require('../../utils/ApiError');
const { createNotification } = require('../notificationService');
const { getIO } = require('../socketService');
const {
  normalizePhone,
  generateBusinessCode,
  upsertCustomerByPhone,
  pickNextSalesAgent,
} = require('./leadRoutingService');

/**
 * WhatsApp Integration Adapter (Plug-and-Play Boundary).
 *
 * NOTE FOR FUTURE DEVELOPER:
 * Meta WhatsApp Cloud API credentials & final client pre-filled message format
 * are intentionally abstracted here. When Meta credentials are ready:
 * 1) Add WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_ACCESS_TOKEN, WHATSAPP_APP_SECRET,
 *    and WHATSAPP_VERIFY_TOKEN in server/.env.
 * 2) Adjust parsePrefilledInquiry() if the client uses a custom field format.
 * 3) Replace the placeholder HTTP dispatch in dispatchToWhatsAppCloud() with fetch().
 */

const WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Parse pre-filled WhatsApp inquiry messages (including website CTA text such as
 * "Hello, I am interested in Dehradun Package") to extract Package, Destination,
 * Nights/Days, Pax, and optional Name automatically.
 */
async function parsePrefilledInquiry(rawText = '') {
  const text = String(rawText || '').trim();
  const templates = await TourItinerary.find({ isTemplate: true, isActive: true })
    .populate('destinationIds', 'name')
    .select('_id code title nights daysCount destinationIds');

  let matchedPackage = null;
  let extractedInterest = '';

  // 1. Exact package code match (e.g., PKG-KASH-4N5D)
  const codeMatch = text.match(/PKG-[A-Z0-9-]+/i);
  if (codeMatch) {
    matchedPackage = templates.find(
      (pkg) => pkg.code.toUpperCase() === codeMatch[0].toUpperCase()
    );
  }

  // 2. Website pre-filled pattern ("Hello, I am interested in Dehradun Package")
  const interestMatch = text.match(
    /(?:interested\s+in|enquiry\s+for|inquiry\s+for|looking\s+for|want)\s+([^.\n,|!?]+)/i
  );
  if (interestMatch) {
    extractedInterest = interestMatch[1].trim();
  }

  // 3. Match by full title substring OR normalized keyword (stripping "tour", "package")
  const cleanKeyword = (str) =>
    str
      .toLowerCase()
      .replace(/\b(tour|package|packages|yatra|holiday|trip)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  if (!matchedPackage && text) {
    const lower = text.toLowerCase();
    matchedPackage = templates.find((pkg) => lower.includes(pkg.title.toLowerCase()));
  }

  if (!matchedPackage && extractedInterest) {
    const kw = cleanKeyword(extractedInterest);
    if (kw.length >= 3) {
      matchedPackage = templates.find((pkg) => {
        const titleLower = pkg.title.toLowerCase();
        const destMatch = (pkg.destinationIds || []).some((d) =>
          (d?.name || '').toLowerCase().includes(kw) || kw.includes((d?.name || '').toLowerCase())
        );
        return titleLower.includes(kw) || destMatch;
      });
    }
  }

  // 4. Extract Nights / Days (e.g., "4N/5D", "4 Nights 5 Days", "3N 4D")
  let nights = matchedPackage?.nights || 0;
  let days = matchedPackage?.daysCount || 0;
  const ndMatch = text.match(/(\d+)\s*n(?:ights?)?\s*[\/,\s-]*\s*(\d+)\s*d(?:ays?)?/i);
  if (ndMatch) {
    nights = Number(ndMatch[1]) || nights;
    days = Number(ndMatch[2]) || days;
  }

  // 5. Extract Pax count (e.g., "4 pax", "4 adults", "Pax: 4")
  let paxAdults = 2;
  const paxMatch =
    text.match(/(?:pax|adults?|members?|persons?)[:\s-]*(\d+)/i) ||
    text.match(/(\d+)\s*(?:pax|adults?|members?|log|people)/i);
  if (paxMatch) {
    paxAdults = Math.max(1, Math.min(50, Number(paxMatch[1]) || 2));
  }

  // 6. Extract optional Name line ("Name: Rahul Verma")
  let extractedName = '';
  const nameMatch = text.match(/(?:name)[:\s-]+([^\n,|]+)/i);
  if (nameMatch) {
    extractedName = nameMatch[1].trim();
  }

  return {
    matchedPackage,
    packageLabel: matchedPackage
      ? `${matchedPackage.title} (${matchedPackage.code})`
      : extractedInterest,
    destinationInterest: matchedPackage?.title || extractedInterest,
    nights,
    days,
    paxAdults,
    extractedName,
  };
}

function isWindowOpen(conversation) {
  if (!conversation?.windowExpiresAt) return false;
  return new Date(conversation.windowExpiresAt).getTime() > Date.now();
}

function emitSocketEvent(eventName, payload, agentId = null) {
  const io = getIO();
  if (!io) return;
  io.to('role:manager').emit(eventName, payload);
  io.to('role:sales_agent').emit(eventName, payload);
  if (agentId) {
    io.to(`user:${agentId.toString()}`).emit(eventName, payload);
  }
}

/**
 * Low-level Meta Cloud API dispatcher (gracefully runs in adapter/simulator mode
 * when WHATSAPP_ACCESS_TOKEN is not yet configured).
 */
async function dispatchToWhatsAppCloud({ toWaPhone, messageType, body, templateName }) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;

  if (!token || !phoneNumberId) {
    return {
      deliveredVia: 'simulator',
      waMessageId: `sim_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    };
  }

  const endpoint = `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`;
  const payload =
    messageType === 'template'
      ? {
          messaging_product: 'whatsapp',
          to: toWaPhone,
          type: 'template',
          template: {
            name: templateName || 'hello_world',
            language: { code: 'en' },
          },
        }
      : {
          messaging_product: 'whatsapp',
          to: toWaPhone,
          type: 'text',
          text: { body },
        };

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error?.message || `WhatsApp Cloud API failed (${response.status})`);
  }

  return {
    deliveredVia: 'meta_cloud_api',
    waMessageId: data?.messages?.[0]?.id || undefined,
  };
}

/**
 * Process an inbound message (from Meta Webhook or local Simulator):
 * - Deduplicates waMessageId
 * - Checks existing phone to prevent duplicate Leads
 * - Auto-extracts Package & Nights/Days
 * - Round-robin assigns new Lead to an active sales_agent
 * - Triggers auto-reply within 24h window & notifies Sales Agent in real time
 */
async function ingestInboundMessage({
  phone,
  waPhone = '',
  name = '',
  rawText = '',
  waMessageId = undefined,
  mediaUrl = '',
  messageType = 'text',
}) {
  if (waMessageId) {
    const existingMsg = await TourMessage.findOne({ waMessageId });
    if (existingMsg) {
      return { deduplicated: true, message: existingMsg };
    }
  }

  const cleanPhone = normalizePhone(phone || waPhone);
  const parsed = await parsePrefilledInquiry(rawText);
  const finalName = name || parsed.extractedName || `WhatsApp Guest ${cleanPhone.slice(-4)}`;

  const { customer } = await upsertCustomerByPhone({
    name: finalName,
    phone: cleanPhone,
    whatsappWaId: waPhone || cleanPhone,
  });

  // Duplicate check: reuse latest open (non-lost, non-booked) lead for same phone if present
  let lead = await TourLead.findOne({
    phone: cleanPhone,
    stage: { $nin: ['booked', 'lost'] },
  }).sort({ createdAt: -1 });

  let isNewLead = false;
  if (!lead) {
    isNewLead = true;
    const assignedAgent = await pickNextSalesAgent();
    lead = await TourLead.create({
      leadCode: generateBusinessCode('LD'),
      customerId: customer._id,
      name: customer.name,
      phone: cleanPhone,
      source: 'whatsapp',
      stage: 'new',
      selectedPackageId: parsed.matchedPackage?._id || null,
      packageLabel: parsed.packageLabel,
      destinationInterest: parsed.destinationInterest || parsed.matchedPackage?.title || '',
      nights: parsed.nights,
      days: parsed.days,
      paxAdults: parsed.paxAdults,
      rawInquiryText: rawText,
      assignedTo: assignedAgent?._id || null,
      activities: [
        {
          type: 'lead_created',
          summary: `Inbound WhatsApp lead captured${
            parsed.packageLabel ? ` for ${parsed.packageLabel}` : ''
          }`,
        },
      ],
    });
  } else if (parsed.matchedPackage && !lead.selectedPackageId) {
    lead.selectedPackageId = parsed.matchedPackage._id;
    lead.packageLabel = parsed.packageLabel;
    lead.nights = lead.nights || parsed.nights;
    lead.days = lead.days || parsed.days;
    await lead.save();
  }

  const now = new Date();
  const windowExpiresAt = new Date(now.getTime() + WINDOW_MS);

  let conversation = await TourConversation.findOne({ waPhone: cleanPhone });
  if (!conversation) {
    conversation = await TourConversation.create({
      leadId: lead._id,
      customerId: customer._id,
      waPhone: cleanPhone,
      assignedAgentId: lead.assignedTo || null,
      status: 'open',
      lastInboundAt: now,
      windowExpiresAt,
      lastMessageAt: now,
      lastMessagePreview: rawText.slice(0, 120) || `[${messageType}]`,
      unreadCount: 1,
    });
  } else {
    conversation.lastInboundAt = now;
    conversation.windowExpiresAt = windowExpiresAt;
    conversation.lastMessageAt = now;
    conversation.lastMessagePreview = rawText.slice(0, 120) || `[${messageType}]`;
    conversation.unreadCount += 1;
    conversation.status = 'open';
    await conversation.save();
  }

  const inboundMsg = await TourMessage.create({
    conversationId: conversation._id,
    waMessageId: waMessageId || undefined,
    direction: 'inbound',
    messageType,
    body: rawText,
    mediaUrl,
    status: 'received',
  });

  // Send automatic acknowledgement only on brand new lead creation
  if (isNewLead) {
    const settings = await TourSetting.getConfig();
    if (settings.whatsappAutoReplyEnabled && settings.whatsappAutoReplyText) {
      const pkgText = parsed.packageLabel ? ` (${parsed.packageLabel})` : '';
      const replyBody = `${settings.whatsappAutoReplyText}${pkgText}`;
      try {
        const dispatch = await dispatchToWhatsAppCloud({
          toWaPhone: `91${cleanPhone}`,
          messageType: 'text',
          body: replyBody,
        });
        await TourMessage.create({
          conversationId: conversation._id,
          waMessageId: dispatch.waMessageId,
          direction: 'outbound',
          messageType: 'text',
          body: replyBody,
          status: 'sent',
        });
      } catch (err) {
        await TourMessage.create({
          conversationId: conversation._id,
          direction: 'outbound',
          messageType: 'text',
          body: replyBody,
          status: 'failed',
          errorDetail: err.message,
        });
      }
    }

    await createNotification({
      recipientId: lead.assignedTo || null,
      targetRole: lead.assignedTo ? null : 'sales_agent',
      type: 'tour_lead_assigned',
      title: `New Tour Lead: ${lead.name}`,
      message: `${parsed.packageLabel || 'WhatsApp Inquiry'} (${cleanPhone}) assigned for follow-up.`,
      entityType: 'TourLead',
      entityId: lead._id,
    });
  }

  emitSocketEvent(
    'tour:message',
    { conversationId: conversation._id, leadId: lead._id, message: inboundMsg },
    lead.assignedTo
  );

  return { deduplicated: false, isNewLead, lead, conversation, message: inboundMsg };
}

/**
 * Send an outbound WhatsApp message from the Shared Inbox.
 * Enforces Meta's 24-hour window rule (requires approved template after 24h).
 */
async function sendOutboundMessage({
  conversation,
  body = '',
  messageType = 'text',
  templateName = '',
  mediaUrl = '',
  actor,
}) {
  if (messageType !== 'template' && !isWindowOpen(conversation)) {
    throw new ApiError(
      400,
      '24-hour WhatsApp reply window has expired. Send an approved WhatsApp Template message instead.',
      { code: 'SESSION_WINDOW_EXPIRED' }
    );
  }

  let status = 'sent';
  let errorDetail = '';
  let waMessageId;

  try {
    const dispatch = await dispatchToWhatsAppCloud({
      toWaPhone: `91${normalizePhone(conversation.waPhone)}`,
      messageType,
      body,
      templateName,
    });
    waMessageId = dispatch.waMessageId;
  } catch (err) {
    status = 'failed';
    errorDetail = err.message;
  }

  const msg = await TourMessage.create({
    conversationId: conversation._id,
    waMessageId,
    direction: 'outbound',
    messageType,
    body: body || `[Template: ${templateName}]`,
    templateName,
    mediaUrl,
    status,
    errorDetail,
    sentBy: actor?._id || null,
  });

  conversation.lastMessageAt = new Date();
  conversation.lastMessagePreview = (body || `[Template: ${templateName}]`).slice(0, 120);
  conversation.unreadCount = 0;
  await conversation.save();

  emitSocketEvent(
    'tour:message',
    { conversationId: conversation._id, leadId: conversation.leadId, message: msg },
    conversation.assignedAgentId
  );

  return msg;
}

module.exports = {
  parsePrefilledInquiry,
  isWindowOpen,
  ingestInboundMessage,
  sendOutboundMessage,
};
