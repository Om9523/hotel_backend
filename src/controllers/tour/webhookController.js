const crypto = require('crypto');
const ApiError = require('../../utils/ApiError');
const { ingestInboundMessage } = require('../../services/tour/whatsappAdapter');

/**
 * Meta WhatsApp Cloud API verification challenge (GET /api/tour/webhooks/whatsapp).
 */
function verifyWhatsAppWebhook(req, res) {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const expectedToken = process.env.WHATSAPP_VERIFY_TOKEN || 'vion_holidays_verify_token';

  if (mode === 'subscribe' && token === expectedToken) {
    return res.status(200).send(challenge);
  }
  return res.status(403).send('Verification failed');
}

/**
 * Meta WhatsApp Cloud API inbound webhook receiver.
 * Verifies X-Hub-Signature-256 when WHATSAPP_APP_SECRET is configured.
 */
async function handleWhatsAppWebhook(req, res, next) {
  try {
    const appSecret = process.env.WHATSAPP_APP_SECRET;
    if (appSecret) {
      const sigHeader = req.headers['x-hub-signature-256'] || '';
      const raw = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
      const expectedSig = `sha256=${crypto.createHmac('sha256', appSecret).update(raw).digest('hex')}`;
      const a = Buffer.from(sigHeader);
      const b = Buffer.from(expectedSig);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        throw new ApiError(401, 'Invalid WhatsApp webhook signature');
      }
    }

    const entries = req.body?.entry || [];
    const results = [];

    for (const entry of entries) {
      for (const change of entry.changes || []) {
        const value = change.value || {};
        const contacts = value.contacts || [];
        const contactName = contacts[0]?.profile?.name || '';

        for (const msg of value.messages || []) {
          const textBody = msg.text?.body || msg.button?.text || msg.interactive?.button_reply?.title || '';
          const out = await ingestInboundMessage({
            phone: msg.from,
            waPhone: msg.from,
            name: contactName,
            rawText: textBody,
            waMessageId: msg.id,
            messageType: msg.type === 'image' ? 'image' : msg.type === 'document' ? 'document' : 'text',
          });
          results.push(out);
        }
      }
    }

    res.status(200).json({ success: true, processed: results.length });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  verifyWhatsAppWebhook,
  handleWhatsAppWebhook,
};
