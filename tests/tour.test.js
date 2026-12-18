process.env.NODE_ENV = 'test';
process.env.USE_IN_MEMORY_DB = 'true';
process.env.JWT_ACCESS_SECRET = 'tour_test_access_secret';
process.env.JWT_REFRESH_SECRET = 'tour_test_refresh_secret';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const crypto = require('crypto');

const { connectDB, disconnectDB } = require('../src/config/db');
const app = require('../src/app');
const { seedDatabase } = require('../src/seed/seed');
const TourConversation = require('../src/models/tour/TourConversation');

async function loginAs(identifier, password = 'RajResidency@123') {
  const res = await request(app).post('/api/auth/login').send({ identifier, password });
  assert.equal(res.status, 200, `Login failed for ${identifier}: ${res.text}`);
  return { token: res.body.data.accessToken, user: res.body.data.user };
}

describe('Sharma Tours & Travels — End-to-End Isolated Module Suite', () => {
  let saToken;
  let mgrToken;
  let salesToken;
  let opsToken;
  let accToken;

  before(async () => {
    await connectDB();
    await seedDatabase({ silent: true });

    saToken = (await loginAs('SA-001')).token;
    mgrToken = (await loginAs('MGR-001')).token;
    // Tour staff must log in and immediately access /api/tour/* WITHOUT punch-in!
    salesToken = (await loginAs('SLS-001')).token;
    opsToken = (await loginAs('OPS-001')).token;
    accToken = (await loginAs('ACC-001')).token;
  });

  after(async () => {
    await disconnectDB();
  });

  it('Tour Staff bypasses Hotel Attendance Gate & Role Isolation works', async () => {
    const meSales = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${salesToken}`);
    assert.equal(meSales.status, 200);
    assert.equal(meSales.body.data.hasPunchedInToday, true);
    assert.equal(meSales.body.data.employee, null);

    // Sales agent can read tour settings & destinations immediately
    const destRes = await request(app)
      .get('/api/tour/destinations')
      .set('Authorization', `Bearer ${salesToken}`);
    assert.equal(destRes.status, 200);
    assert.ok(destRes.body.data.length >= 4);

    // Super Admin is strictly read-only in Tour module
    const saBlocked = await request(app)
      .patch('/api/tour/settings')
      .set('Authorization', `Bearer ${saToken}`)
      .send({ defaultGstPercent: 18 });
    assert.equal(saBlocked.status, 403);

    // Manager can update configurable GST%
    const mgrUpdate = await request(app)
      .patch('/api/tour/settings')
      .set('Authorization', `Bearer ${mgrToken}`)
      .send({ defaultGstPercent: 5, agencyName: 'Sharma Tours & Travels' });
    assert.equal(mgrUpdate.status, 200);
    assert.equal(mgrUpdate.body.data.defaultGstPercent, 5);
  });

  it('Pre-filled WhatsApp Webhook -> Duplicate Phone Check -> Round-Robin Auto-Assign -> 24h Window Guard', async () => {
    // 1. Verify GET challenge
    const challenge = await request(app).get(
      '/api/tour/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=sharma_tours_verify_token&hub.challenge=CHALLENGE_OK'
    );
    assert.equal(challenge.status, 200);
    assert.equal(challenge.text, 'CHALLENGE_OK');

    // 2. Simulate Meta inbound webhook with pre-filled package inquiry
    const payload = {
      entry: [
        {
          changes: [
            {
              value: {
                contacts: [{ profile: { name: 'Anjali Kapoor' } }],
                messages: [
                  {
                    id: 'wamid.test_001',
                    from: '919899112233',
                    type: 'text',
                    text: {
                      body: 'Hi Sharma Tours, I want Manali Escape 3N/4D [PKG-MAN-3N4D] for 4 adults.',
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const whRes = await request(app).post('/api/tour/webhooks/whatsapp').send(payload);
    assert.equal(whRes.status, 200, whRes.text);
    assert.equal(whRes.body.processed, 1);

    // Duplicate message idempotency check
    const whDup = await request(app).post('/api/tour/webhooks/whatsapp').send(payload);
    assert.equal(whDup.status, 200);

    // Lead should exist with extracted package & 3N/4D + auto-assigned
    const leadsRes = await request(app)
      .get('/api/tour/leads?search=9899112233')
      .set('Authorization', `Bearer ${salesToken}`);
    assert.equal(leadsRes.status, 200);
    assert.equal(leadsRes.body.data.items.length, 1);
    const lead = leadsRes.body.data.items[0];
    assert.equal(lead.nights, 3);
    assert.equal(lead.days, 4);
    assert.equal(lead.paxAdults, 4);
    assert.ok(lead.selectedPackageId);
    assert.ok(lead.assignedTo);

    // Same phone sending second message must reuse existing lead (no duplicate)
    await request(app)
      .post('/api/tour/whatsapp/simulate-inbound')
      .set('Authorization', `Bearer ${salesToken}`)
      .send({ phone: '+91 9899112233', message: 'Can you share hotel details?' });

    const leadsAfterSecond = await request(app)
      .get('/api/tour/leads?search=9899112233')
      .set('Authorization', `Bearer ${salesToken}`);
    assert.equal(leadsAfterSecond.body.data.items.length, 1);

    // Reply within 24h window works; expire window -> free-form text blocked, template allowed
    const convs = await request(app)
      .get('/api/tour/conversations')
      .set('Authorization', `Bearer ${salesToken}`);
    const conv = convs.body.data.find((c) => c.waPhone === '9899112233');
    assert.ok(conv);

    const replyOk = await request(app)
      .post(`/api/tour/conversations/${conv._id}/send`)
      .set('Authorization', `Bearer ${salesToken}`)
      .send({ body: 'Sure Anjali ji, preparing Manali quote now.', messageType: 'text' });
    assert.equal(replyOk.status, 201);

    await TourConversation.findByIdAndUpdate(conv._id, {
      windowExpiresAt: new Date(Date.now() - 60000),
    });

    const replyBlocked = await request(app)
      .post(`/api/tour/conversations/${conv._id}/send`)
      .set('Authorization', `Bearer ${salesToken}`)
      .send({ body: 'Outside window message', messageType: 'text' });
    assert.equal(replyBlocked.status, 400);

    const templateOk = await request(app)
      .post(`/api/tour/conversations/${conv._id}/send`)
      .set('Authorization', `Bearer ${salesToken}`)
      .send({ messageType: 'template', templateName: 'itinerary_followup_v1' });
    assert.equal(templateOk.status, 201);

    // 3. Website pre-filled format: "Hello, I am interested in Dehradun Package" (without [PKG-CODE] or XN/YD)
    const dehWh = await request(app)
      .post('/api/tour/webhooks/whatsapp')
      .send({
        entry: [
          {
            changes: [
              {
                value: {
                  contacts: [{ profile: { name: 'Vikas Chauhan' } }],
                  messages: [
                    {
                      id: 'wamid.dehradun_001',
                      from: '919877665544',
                      type: 'text',
                      text: { body: 'Hello, I am interested in Dehradun Package' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      });
    assert.equal(dehWh.status, 200);

    const dehLeadRes = await request(app)
      .get('/api/tour/leads?search=9877665544')
      .set('Authorization', `Bearer ${salesToken}`);
    assert.equal(dehLeadRes.body.data.items.length, 1);
    const dehLead = dehLeadRes.body.data.items[0];
    assert.equal(dehLead.nights, 2);
    assert.equal(dehLead.days, 3);
    assert.ok(dehLead.selectedPackageId, 'Expected Dehradun Package template auto-matched');
  });

  it('Itinerary Cloning -> V1/V2 Versioning -> Customer Share Link (Hidden Cost) -> PDF -> Booking -> Vouchers -> GST Invoice & P&L', async () => {
    const pkgList = await request(app)
      .get('/api/tour/itineraries?isTemplate=true')
      .set('Authorization', `Bearer ${salesToken}`);
    const manaliPkg = pkgList.body.data.find((p) => p.code === 'PKG-MAN-3N4D');
    assert.ok(manaliPkg);

    const leadsRes = await request(app)
      .get('/api/tour/leads?search=9899112233')
      .set('Authorization', `Bearer ${salesToken}`);
    const lead = leadsRes.body.data.items[0];

    // 1. Create Quote V1 from Package Template
    const createQuote = await request(app)
      .post('/api/tour/itineraries')
      .set('Authorization', `Bearer ${salesToken}`)
      .send({
        title: 'Anjali Family Manali 3N/4D',
        templateId: manaliPkg._id,
        leadId: lead._id,
        paxAdults: 4,
        pricingMode: 'per_person',
      });
    assert.equal(createQuote.status, 201, createQuote.text);
    const { itinerary, version: v1 } = createQuote.body.data;
    assert.equal(v1.versionNumber, 1);

    // Send V1
    const sendV1 = await request(app)
      .post(`/api/tour/itineraries/versions/${v1._id}/send`)
      .set('Authorization', `Bearer ${salesToken}`)
      .send({ sendWhatsApp: false });
    assert.equal(sendV1.status, 200);

    // Editing a sent version automatically creates V2
    const saveV2 = await request(app)
      .patch(`/api/tour/itineraries/versions/${v1._id}`)
      .set('Authorization', `Bearer ${salesToken}`)
      .send({ markupType: 'percent', markupValue: 20, discountAmount: 500 });
    assert.equal(saveV2.status, 200);
    assert.equal(saveV2.body.clonedNewVersion, true);
    const v2 = saveV2.body.data;
    assert.equal(v2.versionNumber, 2);

    // Public share link must NEVER leak unitCost or totalInternalCost
    const pubQuote = await request(app).get(`/api/tour/public/quotes/${v2.shareToken}`);
    assert.equal(pubQuote.status, 200, pubQuote.text);
    assert.equal(pubQuote.body.data.quote.totalInternalCost, undefined);
    assert.equal(pubQuote.body.data.quote.markupAmount, undefined);
    assert.ok(pubQuote.body.data.quote.sellingPriceTotal > 0);

    // Customer Quote PDF downloads cleanly
    const quotePdf = await request(app).get(`/api/tour/public/quotes/${v2.shareToken}/pdf`);
    assert.equal(quotePdf.status, 200);
    assert.equal(quotePdf.headers['content-type'], 'application/pdf');

    // Customer accepts quote -> converts to Booking
    const acceptRes = await request(app)
      .post(`/api/tour/public/quotes/${v2.shareToken}/respond`)
      .send({ action: 'accept', comment: 'Looks great!' });
    assert.equal(acceptRes.status, 200);

    const convertRes = await request(app)
      .post(`/api/tour/bookings/convert/${v2._id}`)
      .set('Authorization', `Bearer ${salesToken}`)
      .send({});
    assert.equal(convertRes.status, 201, convertRes.text);
    const booking = convertRes.body.data;

    // Operations creates Hotel Voucher + linked Vendor Payable & downloads Voucher PDF
    const vendorsRes = await request(app)
      .get('/api/tour/vendors')
      .set('Authorization', `Bearer ${opsToken}`);
    const hotelVendor = vendorsRes.body.data.find((v) => v.category === 'hotel');

    const vchRes = await request(app)
      .post(`/api/tour/bookings/${booking._id}/vouchers`)
      .set('Authorization', `Bearer ${opsToken}`)
      .send({
        vendorId: hotelVendor._id,
        serviceType: 'hotel',
        serviceTitle: 'Snow Crest Resort Manali 3N Stay',
        hotelName: 'Snow Crest Resort',
        roomCategory: 'Super Deluxe',
        mealPlan: 'MAP',
        roomsCount: 2,
        vendorStatus: 'confirmed',
        confirmationRef: 'SC-9921',
        agreedVendorCost: 14000,
      });
    assert.equal(vchRes.status, 201, vchRes.text);

    const vchPdf = await request(app)
      .get(`/api/tour/vouchers/${vchRes.body.data._id}/pdf`)
      .set('Authorization', `Bearer ${opsToken}`);
    assert.equal(vchPdf.status, 200);
    assert.equal(vchPdf.headers['content-type'], 'application/pdf');

    // Accounts generates GST Invoice (PDF), records Manual UPI payment, & pays Vendor
    const invRes = await request(app)
      .post('/api/tour/invoices')
      .set('Authorization', `Bearer ${accToken}`)
      .send({ bookingId: booking._id, placeOfSupplyState: 'Delhi' });
    assert.equal(invRes.status, 201, invRes.text);
    const invoice = invRes.body.data;
    assert.ok(invoice.cgst > 0 && invoice.sgst > 0);

    const invPdf = await request(app)
      .get(`/api/tour/invoices/${invoice._id}/pdf`)
      .set('Authorization', `Bearer ${accToken}`);
    assert.equal(invPdf.status, 200);
    assert.equal(invPdf.headers['content-type'], 'application/pdf');

    const payRes = await request(app)
      .post('/api/tour/payments')
      .set('Authorization', `Bearer ${accToken}`)
      .send({
        bookingId: booking._id,
        invoiceId: invoice._id,
        amount: invoice.totalAmount,
        method: 'upi',
        referenceNumber: 'UTR-998877',
      });
    assert.equal(payRes.status, 201, payRes.text);

    // Complete booking -> auto-creates Feedback token -> customer submits feedback
    const completeRes = await request(app)
      .patch(`/api/tour/bookings/${booking._id}/status`)
      .set('Authorization', `Bearer ${opsToken}`)
      .send({ status: 'completed' });
    assert.equal(completeRes.status, 200);

    const fbList = await request(app)
      .get('/api/tour/feedback')
      .set('Authorization', `Bearer ${salesToken}`);
    const fbItem = fbList.body.data.find((f) => f.bookingId?._id === booking._id);
    assert.ok(fbItem);

    const fbSubmit = await request(app)
      .post(`/api/tour/public/feedback/${fbItem.token}`)
      .send({ rating: 5, comments: 'Wonderful Manali trip!' });
    assert.equal(fbSubmit.status, 200);
    assert.equal(fbSubmit.body.data.rating, 5);

    const summaryRes = await request(app)
      .get('/api/tour/reports/summary')
      .set('Authorization', `Bearer ${accToken}`);
    assert.equal(summaryRes.status, 200);
    assert.ok(summaryRes.body.data.financials.totalSales > 0);
    assert.ok(summaryRes.body.data.financials.totalCollected >= invoice.totalAmount);

    // Direct Quote creation with Client Name/Phone + Custom Nights/Days overrides template duration
    const customDaysRes = await request(app)
      .post('/api/tour/itineraries')
      .set('Authorization', `Bearer ${salesToken}`)
      .send({
        title: 'Suresh 5N/6D Custom Manali',
        templateId: manaliPkg._id,
        clientName: 'Suresh Tiwari',
        clientPhone: '9811554433',
        nights: 5,
        daysCount: 6,
        paxAdults: 3,
      });
    assert.equal(customDaysRes.status, 201, customDaysRes.text);
    assert.equal(customDaysRes.body.data.itinerary.nights, 5);
    assert.equal(customDaysRes.body.data.itinerary.daysCount, 6);
    assert.equal(customDaysRes.body.data.version.days.length, 6);
    assert.ok(customDaysRes.body.data.itinerary.leadId);
  });

  it('Vendor Schedule & Double-Booking / Override Prevention works', async () => {
    const cabVendorRes = await request(app)
      .post('/api/tour/vendors')
      .set('Authorization', `Bearer ${opsToken}`)
      .send({
        name: 'Mountain Fleet Cabs',
        category: 'transport',
        contactPerson: 'Vikram Singh',
        phone: '9811009988',
        city: 'Dehradun',
      });
    assert.equal(cabVendorRes.status, 201, cabVendorRes.text);
    const cabVendor = cabVendorRes.body.data;

    // Create two quick quotes -> convert both to bookings
    const q1 = await request(app)
      .post('/api/tour/itineraries')
      .set('Authorization', `Bearer ${salesToken}`)
      .send({
        title: 'Amit Mussoorie Trip',
        clientName: 'Amit Rawat',
        clientPhone: '9811223344',
        nights: 2,
        daysCount: 3,
      });
    assert.equal(q1.status, 201, q1.text);

    const b1Res = await request(app)
      .post(`/api/tour/bookings/convert/${q1.body.data.version._id}`)
      .set('Authorization', `Bearer ${salesToken}`)
      .send({ travelStartDate: '2026-12-20', travelEndDate: '2026-12-23' });
    assert.equal(b1Res.status, 201, b1Res.text);
    const b1 = b1Res.body.data;

    const q2 = await request(app)
      .post('/api/tour/itineraries')
      .set('Authorization', `Bearer ${salesToken}`)
      .send({
        title: 'Neha Rishikesh Trip',
        clientName: 'Neha Bisht',
        clientPhone: '9811223355',
        nights: 2,
        daysCount: 3,
      });
    assert.equal(q2.status, 201, q2.text);

    const b2Res = await request(app)
      .post(`/api/tour/bookings/convert/${q2.body.data.version._id}`)
      .set('Authorization', `Bearer ${salesToken}`)
      .send({ travelStartDate: '2026-12-21', travelEndDate: '2026-12-22' });
    assert.equal(b2Res.status, 201, b2Res.text);
    const b2 = b2Res.body.data;

    // Assign cab vendor + vehicle + driver to booking 1
    const v1Res = await request(app)
      .post(`/api/tour/bookings/${b1._id}/vouchers`)
      .set('Authorization', `Bearer ${opsToken}`)
      .send({
        vendorId: cabVendor._id,
        serviceType: 'cab',
        serviceTitle: 'Innova Crysta',
        serviceDateFrom: '2026-12-20',
        serviceDateTo: '2026-12-23',
        driverName: 'Ramesh',
        driverPhone: '9811002200',
        vehicleNumber: 'UK07TA9900',
        pickupPoint: 'Dehradun Railway Station Gate 1',
        vendorStatus: 'confirmed',
        agreedVendorCost: 9000,
      });
    assert.equal(v1Res.status, 201, v1Res.text);

    // Schedule during overlapping dates -> booked, next free 2026-12-24 (even if range starts earlier!)
    const schedEarly = await request(app)
      .get('/api/tour/vendors/schedule?from=2026-12-18&to=2026-12-25')
      .set('Authorization', `Bearer ${opsToken}`);
    assert.equal(schedEarly.status, 200);
    // Partner hotels are excluded from default cab/driver schedule
    assert.equal(
      schedEarly.body.data.vendors.some((v) => v.vendor.category === 'hotel'),
      false
    );
    const entryEarly = schedEarly.body.data.vendors.find((v) => v.vendor._id === cabVendor._id);
    assert.equal(entryEarly.isFreeInRange, false);
    assert.equal(entryEarly.nextFreeDate, '2026-12-24');

    const schedBusy = await request(app)
      .get('/api/tour/vendors/schedule?from=2026-12-21&to=2026-12-22')
      .set('Authorization', `Bearer ${opsToken}`);
    assert.equal(schedBusy.status, 200);
    const entryBusy = schedBusy.body.data.vendors.find((v) => v.vendor._id === cabVendor._id);
    assert.ok(entryBusy);
    assert.equal(entryBusy.isFreeInRange, false);
    assert.equal(entryBusy.nextFreeDate, '2026-12-24');
    assert.equal(entryBusy.overlappingAssignments[0].clientName, 'Amit Rawat');
    assert.equal(entryBusy.overlappingAssignments[0].location, 'Dehradun Railway Station Gate 1');
    const drvBusy = schedBusy.body.data.driverVehicles.find((d) => d.vehicleNumber === 'UK07TA9900');
    assert.ok(drvBusy);
    assert.equal(drvBusy.isFreeInRange, false);
    assert.equal(drvBusy.nextFreeDate, '2026-12-24');

    // Schedule after 2026-12-24 -> free
    const schedFree = await request(app)
      .get('/api/tour/vendors/schedule?from=2026-12-24&to=2026-12-26')
      .set('Authorization', `Bearer ${opsToken}`);
    const entryFree = schedFree.body.data.vendors.find((v) => v.vendor._id === cabVendor._id);
    assert.equal(entryFree.isFreeInRange, true);

    // Double-booking same vehicle/vendor on overlapping dates -> 409 Conflict
    const conflictRes = await request(app)
      .post(`/api/tour/bookings/${b2._id}/vouchers`)
      .set('Authorization', `Bearer ${opsToken}`)
      .send({
        vendorId: cabVendor._id,
        serviceType: 'cab',
        serviceTitle: 'Innova Attempt 2',
        serviceDateFrom: '2026-12-21',
        serviceDateTo: '2026-12-22',
        vehicleNumber: 'uk 07 ta 9900',
        driverPhone: '9999888877',
        pickupPoint: 'ISBT Dehradun',
      });
    assert.equal(conflictRes.status, 409);

    // Different vehicle + driver from same fleet vendor WITH explicit confirmation -> 201
    const separateVehRes = await request(app)
      .post(`/api/tour/bookings/${b2._id}/vouchers`)
      .set('Authorization', `Bearer ${opsToken}`)
      .send({
        vendorId: cabVendor._id,
        serviceType: 'cab',
        serviceTitle: 'Dzire Second Cab',
        serviceDateFrom: '2026-12-21',
        serviceDateTo: '2026-12-22',
        driverName: 'Suresh',
        driverPhone: '9811002299',
        vehicleNumber: 'UK07TA9901',
        pickupPoint: 'ISBT Dehradun',
        allowMultipleFromVendor: true,
      });
    assert.equal(separateVehRes.status, 201, separateVehRes.text);
  });
});
