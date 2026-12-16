const crypto = require('crypto');
const User = require('../../models/User');
const TourCustomer = require('../../models/tour/TourCustomer');
const TourSetting = require('../../models/tour/TourSetting');

/**
 * Normalize Indian phone numbers to a clean 10-digit string when applicable
 * so duplicate checks match "+91 98112 23344", "09811223344", and "9811223344".
 */
function normalizePhone(rawPhone = '') {
  const digits = String(rawPhone).replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

/**
 * Generate readable business identifiers (e.g. LD-20261215-A1B2C3).
 */
function generateBusinessCode(prefix) {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randPart = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${datePart}-${randPart}`;
}

/**
 * Deduplicate customer by normalized phone number. Updates missing profile fields cleanly.
 */
async function upsertCustomerByPhone({
  name,
  phone,
  email = '',
  city = '',
  state = '',
  address = '',
  gstin = '',
  whatsappWaId = '',
  actorId = null,
}) {
  const cleanPhone = normalizePhone(phone);
  if (!cleanPhone) {
    throw new Error('Valid phone number is required for customer record');
  }

  let customer = await TourCustomer.findOne({ phone: cleanPhone });
  if (!customer) {
    customer = await TourCustomer.create({
      name: (name || `Guest ${cleanPhone.slice(-4)}`).trim(),
      phone: cleanPhone,
      whatsappWaId: whatsappWaId || cleanPhone,
      email,
      city,
      state,
      address,
      gstin,
      createdBy: actorId,
    });
    return { customer, created: true };
  }

  let dirty = false;
  if (name && (!customer.name || customer.name.startsWith('Guest '))) {
    customer.name = name.trim();
    dirty = true;
  }
  if (email && !customer.email) {
    customer.email = email;
    dirty = true;
  }
  if (whatsappWaId && !customer.whatsappWaId) {
    customer.whatsappWaId = whatsappWaId;
    dirty = true;
  }
  if (city && !customer.city) {
    customer.city = city;
    dirty = true;
  }
  if (state && !customer.state) {
    customer.state = state;
    dirty = true;
  }
  if (address && !customer.address) {
    customer.address = address;
    dirty = true;
  }
  if (gstin && !customer.gstin) {
    customer.gstin = gstin;
    dirty = true;
  }
  if (dirty) await customer.save();

  return { customer, created: false };
}

/**
 * Round-robin auto-assignment across active sales_agent users.
 * Falls back to an active manager if no sales_agent exists yet.
 */
async function pickNextSalesAgent() {
  let agents = await User.find({ role: 'sales_agent', isActive: true })
    .select('_id name employeeCode role')
    .sort({ employeeCode: 1 });

  if (agents.length === 0) {
    agents = await User.find({ role: 'manager', isActive: true })
      .select('_id name employeeCode role')
      .sort({ employeeCode: 1 });
  }

  if (agents.length === 0) return null;

  const settings = await TourSetting.getConfig();
  const idx = settings.roundRobinIndex % agents.length;
  const chosen = agents[idx];

  settings.roundRobinIndex = (idx + 1) % Math.max(agents.length, 1);
  await settings.save();

  return chosen;
}

module.exports = {
  normalizePhone,
  generateBusinessCode,
  upsertCustomerByPhone,
  pickNextSalesAgent,
};
