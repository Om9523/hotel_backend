process.env.NODE_ENV = 'test';
process.env.USE_IN_MEMORY_DB = 'true';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { connectDB, disconnectDB } = require('../src/config/db');
const app = require('../src/app');
const { seedDatabase } = require('../src/seed/seed');
const Shift = require('../src/models/Shift');
const Employee = require('../src/models/Employee');
const { evaluatePunchIn, evaluatePunchOut } = require('../src/services/attendanceService');

let saToken = '';
let mgrToken = '';
let recToken = '';
let hkToken = '';
let kitToken = '';

async function loginAs(identifier, password = 'RajResidency@123') {
  const res = await request(app).post('/api/auth/login').send({ identifier, password });
  assert.equal(res.status, 200, `Login failed for ${identifier}: ${res.text}`);
  return res.body.data;
}

describe('hotel HMS — Full End-to-End API & RBAC Suite', () => {
  before(async () => {
    await connectDB();
    await seedDatabase({ silent: true });

    saToken = (await loginAs('SA-001')).accessToken;
    mgrToken = (await loginAs('MGR-001')).accessToken;
    recToken = (await loginAs('REC-001')).accessToken;
    hkToken = (await loginAs('HKP-001')).accessToken;
    kitToken = (await loginAs('KIT-001')).accessToken;
  });

  after(async () => {
    await disconnectDB();
  });

  it('Phase 1: Super Admin creates Manager, enforces forced password change & read-only guardrails', async () => {
    // Super Admin cannot create rooms or edit employees
    const forbiddenRoom = await request(app)
      .post('/api/rooms')
      .set('Authorization', `Bearer ${saToken}`)
      .send({ roomNumber: '999', floor: 9, type: 'Suite', ratePerNight: 5000 });
    assert.equal(forbiddenRoom.status, 403);

    // Super Admin creates a new Manager
    const createMgr = await request(app)
      .post('/api/users/managers')
      .set('Authorization', `Bearer ${saToken}`)
      .send({
        name: 'Priya Nair',
        mobile: '9820999999',
        email: 'priya.mgr@rajresidency.in',
        temporaryPassword: 'TempPass@123',
      });
    assert.equal(createMgr.status, 201);
    assert.equal(createMgr.body.data.mustChangePassword, true);

    // First login forces password change before operational endpoints
    const newMgrLogin = await loginAs('priya.mgr@rajresidency.in', 'TempPass@123');
    assert.equal(newMgrLogin.user.mustChangePassword, true);

    const blockedRes = await request(app)
      .get('/api/rooms')
      .set('Authorization', `Bearer ${newMgrLogin.accessToken}`);
    assert.equal(blockedRes.status, 403);

    // Change password unlocks endpoints
    const chgRes = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${newMgrLogin.accessToken}`)
      .send({ currentPassword: 'TempPass@123', newPassword: 'NewStrong@123' });
    assert.equal(chgRes.status, 200);

    // Before punching in, operational APIs require punch-in
    const blockedPunch = await request(app)
      .get('/api/rooms')
      .set('Authorization', `Bearer ${newMgrLogin.accessToken}`);
    assert.equal(blockedPunch.status, 403);
    assert.equal(blockedPunch.body.details?.code, 'PUNCH_IN_REQUIRED');

    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'
    );
    const newMgrPunch = await request(app)
      .post('/api/attendance/punch-in')
      .set('Authorization', `Bearer ${newMgrLogin.accessToken}`)
      .field('location', JSON.stringify({ lat: 19.076, lng: 72.8777, label: 'Admin Desk' }))
      .attach('photo', tinyPng, 'new-mgr.png');
    assert.equal(newMgrPunch.status, 201);

    const allowedRes = await request(app)
      .get('/api/rooms')
      .set('Authorization', `Bearer ${newMgrLogin.accessToken}`);
    assert.equal(allowedRes.status, 200);
  });

  it('Phase 2 & 3: Punch-In Gate Enforcement -> Room Check-in -> Check-out -> Cleaning -> 5-Photo Reject -> Resubmit -> Approve', async () => {
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'
    );

    // Super Admin bypasses punch-in gate
    const saDash = await request(app)
      .get('/api/dashboard/summary')
      .set('Authorization', `Bearer ${saToken}`);
    assert.equal(saDash.status, 200);

    // Manager, Reception & Housekeeping are blocked until they punch in
    const mgrBefore = await request(app)
      .get('/api/dashboard/summary')
      .set('Authorization', `Bearer ${mgrToken}`);
    assert.equal(mgrBefore.status, 403);

    const recBefore = await request(app)
      .get('/api/rooms')
      .set('Authorization', `Bearer ${recToken}`);
    assert.equal(recBefore.status, 403);

    const hkBefore = await request(app)
      .get('/api/housekeeping/tasks')
      .set('Authorization', `Bearer ${hkToken}`);
    assert.equal(hkBefore.status, 403);

    // Punch in Manager, Reception & Housekeeping with photo + GPS location
    const mgrPunch = await request(app)
      .post('/api/attendance/punch-in')
      .set('Authorization', `Bearer ${mgrToken}`)
      .field('location', JSON.stringify({ lat: 19.0761, lng: 72.8778, label: 'Manager Office' }))
      .attach('photo', tinyPng, 'manager-selfie.png');
    assert.equal(mgrPunch.status, 201);
    assert.ok(mgrPunch.body.data.punchInPhotoUrl);

    const recPunch = await request(app)
      .post('/api/attendance/punch-in')
      .set('Authorization', `Bearer ${recToken}`)
      .field('location', JSON.stringify({ lat: 19.076, lng: 72.8777, label: 'Front Desk Terminal' }))
      .attach('photo', tinyPng, 'reception-selfie.png');
    assert.equal(recPunch.status, 201);
    assert.ok(recPunch.body.data.punchInPhotoUrl);
    assert.equal(recPunch.body.data.punchInLocation.lat, 19.076);

    const hkPunch = await request(app)
      .post('/api/attendance/punch-in')
      .set('Authorization', `Bearer ${hkToken}`)
      .field('location', JSON.stringify({ lat: 19.0762, lng: 72.8779, label: 'Floor 1 Corridor' }))
      .attach('photo', tinyPng, 'hk-selfie.png');
    assert.equal(hkPunch.status, 201);

    const recMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${recToken}`);
    assert.equal(recMe.status, 200);
    assert.equal(recMe.body.data.hasPunchedInToday, true);
    // Manager creates Room 301
    const roomRes = await request(app)
      .post('/api/rooms')
      .set('Authorization', `Bearer ${mgrToken}`)
      .send({ roomNumber: '301', floor: 3, type: 'Suite', ratePerNight: 7000 });
    assert.equal(roomRes.status, 201);
    const roomId = roomRes.body.data._id;

    // Reception checks in guest
    const checkInRes = await request(app)
      .post('/api/stays/check-in')
      .set('Authorization', `Bearer ${recToken}`)
      .send({ roomId, guestName: 'Karan Johar', guestPhone: '9811111111', guestCount: 2 });
    assert.equal(checkInRes.status, 201);
    assert.equal(checkInRes.body.data.room.status, 'occupied');
    const stayId = checkInRes.body.data.stay._id;

    // Reception checks out guest -> room moves to cleaning & task created
    const checkOutRes = await request(app)
      .post(`/api/stays/${stayId}/check-out`)
      .set('Authorization', `Bearer ${recToken}`);
    assert.equal(checkOutRes.status, 200);
    assert.equal(checkOutRes.body.data.room.status, 'cleaning');
    const taskId = checkOutRes.body.data.task._id;

    // Housekeeper starts task
    const startRes = await request(app)
      .post(`/api/housekeeping/${taskId}/start`)
      .set('Authorization', `Bearer ${hkToken}`);
    assert.equal(startRes.status, 200);

    // Submit blocked before all 5 photos
    const earlySubmit = await request(app)
      .post(`/api/housekeeping/${taskId}/submit`)
      .set('Authorization', `Bearer ${hkToken}`);
    assert.equal(earlySubmit.status, 400);

    const photoTypes = ['washroom', 'bed', 'top_to_bottom', 'dustbin', 'curtain'];
    const fakeJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

    for (const pt of photoTypes) {
      const upRes = await request(app)
        .post(`/api/housekeeping/${taskId}/photos`)
        .set('Authorization', `Bearer ${hkToken}`)
        .field('photoType', pt)
        .attach('photo', fakeJpg, `${pt}.jpg`);
      assert.equal(upRes.status, 201, `Upload failed for ${pt}: ${upRes.text}`);
    }

    // Submit now succeeds -> room becomes ready
    const submitRes = await request(app)
      .post(`/api/housekeeping/${taskId}/submit`)
      .set('Authorization', `Bearer ${hkToken}`);
    assert.equal(submitRes.status, 200);
    assert.equal(submitRes.body.data.status, 'submitted');

    // Manager rejects with reason -> room stays cleaning
    const rejectRes = await request(app)
      .post(`/api/housekeeping/${taskId}/reject`)
      .set('Authorization', `Bearer ${mgrToken}`)
      .send({ reason: 'Mirror smudge in washroom, please re-clean' });
    assert.equal(rejectRes.status, 200);
    assert.equal(rejectRes.body.data.status, 'rejected');

    // Housekeeper re-uploads 5 photos (cycle 2) and submits again
    for (const pt of photoTypes) {
      const upRes = await request(app)
        .post(`/api/housekeeping/${taskId}/photos`)
        .set('Authorization', `Bearer ${hkToken}`)
        .field('photoType', pt)
        .attach('photo', fakeJpg, `${pt}_v2.jpg`);
      assert.equal(upRes.status, 201);
    }

    const resubmitRes = await request(app)
      .post(`/api/housekeeping/${taskId}/submit`)
      .set('Authorization', `Bearer ${hkToken}`);
    assert.equal(resubmitRes.status, 200);

    // Manager approves -> room becomes available
    const approveRes = await request(app)
      .post(`/api/housekeeping/${taskId}/approve`)
      .set('Authorization', `Bearer ${mgrToken}`);
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.body.data.status, 'approved');

    // Permanent history retains all 10 photos (5 from cycle 1 + 5 from cycle 2)
    const historyRes = await request(app)
      .get(`/api/rooms/${roomId}/history`)
      .set('Authorization', `Bearer ${mgrToken}`);
    assert.equal(historyRes.status, 200);
    assert.equal(historyRes.body.data.room.status, 'available');
    assert.equal(historyRes.body.data.tasks[0].photos.length, 10);
  });

  it('Phase 4: Punch In/Out, Duplicate Guard, Night Shift Midnight Crossing & Correction Audit', async () => {
    // Kitchen staff punches in & duplicate punch-in is rejected
    const pIn = await request(app)
      .post('/api/attendance/punch-in')
      .set('Authorization', `Bearer ${kitToken}`)
      .send({ location: { label: 'Hotel Kitchen Entrance' } });
    assert.equal(pIn.status, 201);

    const dup = await request(app)
      .post('/api/attendance/punch-in')
      .set('Authorization', `Bearer ${kitToken}`)
      .send({});
    assert.equal(dup.status, 409);

    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'
    );
    const pOut = await request(app)
      .post('/api/attendance/punch-out')
      .set('Authorization', `Bearer ${kitToken}`)
      .field('location', JSON.stringify({ lat: 19.0765, lng: 72.8781, label: 'Hotel Kitchen Exit' }))
      .attach('photo', tinyPng, 'kit-punchout.png');
    assert.equal(pOut.status, 200);
    assert.ok(pOut.body.data.punchOutPhotoUrl);
    assert.equal(pOut.body.data.punchOutLocation.lat, 19.0765);

    // Verify Night shift crossing midnight logic (22:00 - 06:00)
    const nightShift = await Shift.findOne({ code: 'NGHT' });
    const earlyMorningPunch = new Date(2026, 11, 9, 0, 15, 0); // Dec 9 00:15 AM
    const evaluated = evaluatePunchIn(nightShift, earlyMorningPunch);
    assert.equal(evaluated.anchorDate, '2026-12-08'); // Belongs to Dec 8 night shift
    assert.equal(evaluated.status, 'late');

    const punchInAt = new Date(2026, 11, 8, 22, 0, 0);
    const punchOutAt = new Date(2026, 11, 9, 7, 0, 0); // 9 hrs (1 hr OT)
    const outEval = evaluatePunchOut(nightShift, punchInAt, punchOutAt);
    assert.equal(outEval.workingMinutes, 540);
    assert.equal(outEval.overtimeMinutes, 60);

    // Manager attendance correction requires reason & logs audit
    const kitEmp = await Employee.findOne({ employeeCode: 'KIT-001' });
    const corrRes = await request(app)
      .put('/api/attendance/correct')
      .set('Authorization', `Bearer ${mgrToken}`)
      .send({
        employeeId: kitEmp._id.toString(),
        date: '2026-12-01',
        status: 'on_time',
        reason: 'Biometric sync delay verified by supervisor',
      });
    assert.equal(corrRes.status, 200);
    assert.equal(corrRes.body.data.isManualCorrection, true);
  });

  it('Phase 5 & 6: Leave Approval -> Salary Calculation -> PDF Slip -> Month Finalize -> Dashboard & Audit', async () => {
    const applyRes = await request(app)
      .post('/api/leaves')
      .set('Authorization', `Bearer ${hkToken}`)
      .send({
        fromDate: '2026-12-20',
        toDate: '2026-12-21',
        type: 'paid',
        reason: 'Medical checkup in city hospital',
      });
    assert.equal(applyRes.status, 201);
    const leaveId = applyRes.body.data._id;

    const appLeave = await request(app)
      .post(`/api/leaves/${leaveId}/approve`)
      .set('Authorization', `Bearer ${mgrToken}`)
      .send({ comment: 'Approved' });
    assert.equal(appLeave.status, 200);
    assert.equal(appLeave.body.data.status, 'approved');

    // Calculate monthly salaries
    const salRes = await request(app)
      .get('/api/salaries?month=2026-12')
      .set('Authorization', `Bearer ${mgrToken}`);
    assert.equal(salRes.status, 200);
    assert.ok(salRes.body.data.salaries.length >= 7);

    // Download PDF salary slip
    const firstSalaryId = salRes.body.data.salaries[0]._id;
    const pdfRes = await request(app)
      .get(`/api/salaries/${firstSalaryId}/slip`)
      .set('Authorization', `Bearer ${mgrToken}`);
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers['content-type'], 'application/pdf');

    // Finalize month locks further recalculations
    const finRes = await request(app)
      .post('/api/salaries/finalize')
      .set('Authorization', `Bearer ${mgrToken}`)
      .send({ month: '2026-12' });
    assert.equal(finRes.status, 200);
    assert.equal(finRes.body.data.isFinalized, true);

    const recalcLocked = await request(app)
      .post('/api/salaries/recalculate')
      .set('Authorization', `Bearer ${mgrToken}`)
      .send({ month: '2026-12' });
    assert.equal(recalcLocked.status, 400);

    // Dashboard & Audit Log
    const dashRes = await request(app)
      .get('/api/dashboard/summary')
      .set('Authorization', `Bearer ${mgrToken}`);
    assert.equal(dashRes.status, 200);

    const auditRes = await request(app)
      .get('/api/dashboard/audit-logs')
      .set('Authorization', `Bearer ${saToken}`);
    assert.equal(auditRes.status, 200);
    assert.ok(auditRes.body.data.length > 5);
  });

  it('Phase 7: Today Attendance Overview and Salary Editing RBAC', async () => {
    // Super Admin & Manager can inspect Today Overview (who punched in vs not punched in yet)
    const todayRes = await request(app)
      .get('/api/attendance/today')
      .set('Authorization', `Bearer ${saToken}`);
    assert.equal(todayRes.status, 200);
    assert.ok(todayRes.body.data.presentRecords.length >= 3);
    assert.ok(Array.isArray(todayRes.body.data.notPunchedIn));

    // Calculate draft month 2027-01 for salary editing tests
    const janSalRes = await request(app)
      .get('/api/salaries?month=2027-01')
      .set('Authorization', `Bearer ${saToken}`);
    assert.equal(janSalRes.status, 200);
    const janSalaries = janSalRes.body.data.salaries;
    const mgrSalaryRow = janSalaries.find((s) => s.employeeId?.department === 'manager');
    const recSalaryRow = janSalaries.find((s) => s.employeeId?.department === 'reception');
    assert.ok(mgrSalaryRow, 'Expected Manager salary row');
    assert.ok(recSalaryRow, 'Expected Reception salary row');

    // Manager CANNOT edit a Manager's salary or daily rate
    const mgrBlockedSalaryEdit = await request(app)
      .patch(`/api/salaries/${mgrSalaryRow._id}`)
      .set('Authorization', `Bearer ${mgrToken}`)
      .send({ bonusAmount: 500 });
    assert.equal(mgrBlockedSalaryEdit.status, 403);

    const mgrBlockedRateEdit = await request(app)
      .patch(`/api/employees/${mgrSalaryRow.employeeId._id}/salary-rate`)
      .set('Authorization', `Bearer ${mgrToken}`)
      .send({ dailyRate: 2500 });
    assert.equal(mgrBlockedRateEdit.status, 403);

    // Manager CAN edit Reception/Employee salary
    const mgrEditRec = await request(app)
      .patch(`/api/salaries/${recSalaryRow._id}`)
      .set('Authorization', `Bearer ${mgrToken}`)
      .send({ bonusAmount: 400, adjustmentNote: 'Weekend front-desk bonus' });
    assert.equal(mgrEditRec.status, 200);
    assert.equal(mgrEditRec.body.data.bonusAmount, 400);

    // Super Admin CAN edit BOTH Manager & Employee salaries + dailyRate
    const saEditMgr = await request(app)
      .patch(`/api/salaries/${mgrSalaryRow._id}`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ dailyRate: 2000, bonusAmount: 1000, adjustmentNote: 'Annual review increment' });
    assert.equal(saEditMgr.status, 200);
    assert.equal(saEditMgr.body.data.dailyRate, 2000);
    assert.equal(saEditMgr.body.data.bonusAmount, 1000);

    const saEditRecRate = await request(app)
      .patch(`/api/employees/${recSalaryRow.employeeId._id}/salary-rate`)
      .set('Authorization', `Bearer ${saToken}`)
      .send({ dailyRate: 900 });
    assert.equal(saEditRecRate.status, 200);
    assert.equal(saEditRecRate.body.data.dailyRate, 900);

    // Staff can view own salary slips & download own PDF slip
    const recMySlips = await request(app)
      .get('/api/salaries/my')
      .set('Authorization', `Bearer ${recToken}`);
    assert.equal(recMySlips.status, 200);
    assert.ok(recMySlips.body.data.length >= 1);

    const recPdf = await request(app)
      .get(`/api/salaries/${recSalaryRow._id}/slip`)
      .set('Authorization', `Bearer ${recToken}`);
    assert.equal(recPdf.status, 200);
    assert.equal(recPdf.headers['content-type'], 'application/pdf');
  });

  it('Phase 8: Multi-Room Advance Booking Guest IDs, Room KYC Update & Check-In Preservation', async () => {
    const now = new Date();
    const tomorrow = new Date(now.getTime() + 86400000);

    // Create 2-room advance booking (Standard + Deluxe) with Lead ID + Room 2 Guest ID
    const bkRes = await request(app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${recToken}`)
      .send({
        source: 'direct',
        guestName: 'Amit Sharma',
        guestPhone: '9820111222',
        idType: 'aadhar',
        idNumber: '1111-2222-3333',
        idDocumentUrl: 'https://example.com/lead-amit.jpg',
        checkInAt: now.toISOString(),
        checkOutAt: tomorrow.toISOString(),
        advanceAmount: 2000,
        rooms: [
          {
            roomType: 'Standard',
            discountAmount: 200,
            guests: [
              {
                name: 'Amit Sharma',
                phone: '9820111222',
                idType: 'aadhar',
                idNumber: '1111-2222-3333',
                idDocumentUrl: 'https://example.com/lead-amit.jpg',
              },
            ],
          },
          {
            roomType: 'Deluxe',
            discountAmount: 300,
            guests: [
              {
                name: 'Neha Sharma',
                phone: '9820111222',
                idType: 'pan',
                idNumber: 'ABCDE1234F',
                idDocumentUrl: 'https://example.com/neha-pan.jpg',
              },
            ],
          },
        ],
      });
    assert.equal(bkRes.status, 201, bkRes.text);
    const bk = bkRes.body.data;
    assert.equal(bk.rooms.length, 2);
    assert.equal(bk.rooms[0].discountAmount, 200);
    assert.equal(bk.rooms[1].discountAmount, 300);
    assert.equal(bk.discountAmount, 500);
    assert.equal(bk.rooms[0].guests[0].idDocumentUrl, 'https://example.com/lead-amit.jpg');
    assert.equal(bk.rooms[1].guests[0].idDocumentUrl, 'https://example.com/neha-pan.jpg');

    // Add a second guest + ID to Room 2 via PATCH /api/bookings/:id/rooms/:bookingRoomId/guests
    const updateGuestsRes = await request(app)
      .patch(`/api/bookings/${bk._id}/rooms/${bk.rooms[1]._id}/guests`)
      .set('Authorization', `Bearer ${recToken}`)
      .send({
        guests: [
          {
            name: 'Neha Sharma',
            phone: '9820111222',
            idType: 'pan',
            idNumber: 'ABCDE1234F',
            idDocumentUrl: 'https://example.com/neha-pan.jpg',
          },
          {
            name: 'Riya Sharma',
            phone: '9820111223',
            idType: 'passport',
            idNumber: 'P987654',
            idDocumentUrl: 'https://example.com/riya-passport.jpg',
          },
        ],
      });
    assert.equal(updateGuestsRes.status, 200);
    assert.equal(updateGuestsRes.body.data.rooms[1].guests.length, 2);

    // Folio endpoint returns both rooms and all uploaded guest IDs
    const folioRes = await request(app)
      .get(`/api/accounting/booking/${bk._id}`)
      .set('Authorization', `Bearer ${recToken}`);
    assert.equal(folioRes.status, 200);
    assert.equal(folioRes.body.data.booking.rooms[0].guests.length, 1);
    assert.equal(folioRes.body.data.booking.rooms[1].guests.length, 2);

    // Allocate available rooms and direct check-in with amountReceived = 0
    const availRes = await request(app)
      .get(`/api/bookings/availability?checkInAt=${encodeURIComponent(now.toISOString())}&checkOutAt=${encodeURIComponent(tomorrow.toISOString())}`)
      .set('Authorization', `Bearer ${recToken}`);
    assert.equal(availRes.status, 200);
    const stdRoom = availRes.body.data.find((r) => r.type === 'Standard');
    const dlxRoom = availRes.body.data.find((r) => r.type === 'Deluxe');
    assert.ok(stdRoom && dlxRoom, 'Expected available Standard and Deluxe rooms');

    const alloc1 = await request(app)
      .post(`/api/bookings/${bk._id}/rooms/${bk.rooms[0]._id}/allocate`)
      .set('Authorization', `Bearer ${recToken}`)
      .send({ roomId: stdRoom._id });
    assert.equal(alloc1.status, 200);

    const alloc2 = await request(app)
      .post(`/api/bookings/${bk._id}/rooms/${bk.rooms[1]._id}/allocate`)
      .set('Authorization', `Bearer ${recToken}`)
      .send({ roomId: dlxRoom._id });
    assert.equal(alloc2.status, 200);

    const ci1 = await request(app)
      .post(`/api/bookings/${bk._id}/rooms/${bk.rooms[0]._id}/check-in`)
      .set('Authorization', `Bearer ${recToken}`)
      .send({ amountReceived: 0 });
    assert.equal(ci1.status, 201, ci1.text);

    // Collect remaining balance via POST /api/accounting
    const folioMid = await request(app)
      .get(`/api/accounting/booking/${bk._id}`)
      .set('Authorization', `Bearer ${recToken}`);
    const due = folioMid.body.data.summary.balanceDue;
    if (due > 0) {
      const payRes = await request(app)
        .post('/api/accounting')
        .set('Authorization', `Bearer ${recToken}`)
        .send({
          bookingId: bk._id,
          payerName: 'Amit Sharma',
          payerPhone: '9820111222',
          type: 'room_charge',
          direction: 'received',
          amount: due,
          paymentMethod: 'upi',
          referenceNumber: 'UPI-TEST-99',
        });
      assert.equal(payRes.status, 201);
    }

    const folioPaid = await request(app)
      .get(`/api/accounting/booking/${bk._id}`)
      .set('Authorization', `Bearer ${recToken}`);
    assert.equal(folioPaid.status, 200);
    assert.equal(folioPaid.body.data.summary.balanceDue, 0);

    // Real-world scenario: Guest 2 for Room 2 (Deluxe) never arrived -> cancel Room 2, release it, and refund excess
    const cancelRoomRes = await request(app)
      .post(`/api/bookings/${bk._id}/rooms/${bk.rooms[1]._id}/cancel`)
      .set('Authorization', `Bearer ${recToken}`);
    assert.equal(cancelRoomRes.status, 200);
    assert.equal(cancelRoomRes.body.data.rooms[1].status, 'cancelled');
    assert.equal(cancelRoomRes.body.data.status, 'checked_in');

    const folioAfterCancel = await request(app)
      .get(`/api/accounting/booking/${bk._id}`)
      .set('Authorization', `Bearer ${recToken}`);
    assert.equal(folioAfterCancel.status, 200);
    assert.ok(folioAfterCancel.body.data.summary.refundableAmount > 0, 'Expected refundable amount after cancelling paid Room 2');

    const refundRes = await request(app)
      .post('/api/accounting')
      .set('Authorization', `Bearer ${recToken}`)
      .send({
        bookingId: bk._id,
        payerName: 'Amit Sharma',
        payerPhone: '9820111222',
        type: 'refund',
        direction: 'refund',
        amount: folioAfterCancel.body.data.summary.refundableAmount,
        paymentMethod: 'upi',
        referenceNumber: 'REFUND-NO-SHOW',
      });
    assert.equal(refundRes.status, 201);

    const folioSettled = await request(app)
      .get(`/api/accounting/booking/${bk._id}`)
      .set('Authorization', `Bearer ${recToken}`);
    assert.equal(folioSettled.body.data.summary.refundableAmount, 0);

    // Vendor booking links to Vendor profile summary, bookings & guests list
    const venCreate = await request(app)
      .post('/api/vendors')
      .set('Authorization', `Bearer ${mgrToken}`)
      .send({
        name: 'Shree Travels',
        type: 'travel_agency',
        contactPerson: 'Vikas Mehta',
        phone: '9811223344',
        commissionPercent: 10,
      });
    assert.equal(venCreate.status, 201, venCreate.text);
    const vendorId = venCreate.body.data._id;

    const venBooking = await request(app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${recToken}`)
      .send({
        source: 'vendor',
        vendorId,
        vendorReference: 'SHREE-99',
        guestName: 'Rohan Kulkarni',
        guestPhone: '9833001122',
        checkInAt: now.toISOString(),
        checkOutAt: tomorrow.toISOString(),
        rooms: [
          {
            roomType: 'Standard',
            guests: [
              { name: 'Rohan Kulkarni', phone: '9833001122' },
              { name: 'Meera Kulkarni', phone: '9833001123' },
            ],
          },
        ],
      });
    assert.equal(venBooking.status, 201, venBooking.text);

    const venList = await request(app)
      .get('/api/vendors')
      .set('Authorization', `Bearer ${mgrToken}`);
    assert.equal(venList.status, 200);
    const shree = venList.body.data.find((v) => v._id === vendorId);
    assert.ok(shree);
    assert.equal(shree.bookingCount, 1);
    assert.equal(shree.totalGuests, 2);

    const venProfile = await request(app)
      .get(`/api/vendors/${vendorId}/bookings`)
      .set('Authorization', `Bearer ${saToken}`);
    assert.equal(venProfile.status, 200);
    assert.equal(venProfile.body.data.summary.bookingCount, 1);
    assert.equal(venProfile.body.data.summary.totalGuests, 2);
    assert.equal(venProfile.body.data.bookings.length, 1);
    assert.equal(venProfile.body.data.guests.length, 2);
  });

  it('Phase 9: Rooms & Map Walk-In Extra Charges, Live Dues, Mid-Stay Payment & Check-Out Settlement', async () => {
    const createRoomRes = await request(app)
      .post('/api/rooms')
      .set('Authorization', `Bearer ${mgrToken}`)
      .send({ roomNumber: '305', floor: 3, type: 'Deluxe', ratePerNight: 3000 });
    assert.equal(createRoomRes.status, 201, createRoomRes.text);
    const room305Id = createRoomRes.body.data._id;

    // Walk-in check-in with ₹1000 advance paid (₹2000 due)
    const ciRes = await request(app)
      .post('/api/stays/check-in')
      .set('Authorization', `Bearer ${recToken}`)
      .send({
        roomId: room305Id,
        guestName: 'Suresh Iyer',
        guestPhone: '9845001122',
        roomRate: 3000,
        discountAmount: 0,
        amountToPay: 3000,
        amountReceived: 1000,
        paymentMethod: 'cash',
      });
    assert.equal(ciRes.status, 201, ciRes.text);
    const stayId = ciRes.body.data.stay._id;

    // Add extra charges: Water Bottle ₹20 & Tea ₹40 (total extras = ₹60)
    const addWater = await request(app)
      .post('/api/accounting/additional-charge')
      .set('Authorization', `Bearer ${recToken}`)
      .send({ stayId, description: 'Water Bottle', amount: 20 });
    assert.equal(addWater.status, 201, addWater.text);

    const addTea = await request(app)
      .post('/api/accounting/additional-charge')
      .set('Authorization', `Bearer ${recToken}`)
      .send({ stayId, description: 'Tea / Coffee', amount: 40 });
    assert.equal(addTea.status, 201, addTea.text);

    // GET /api/rooms should include live billing dues for Room 305: 3000 + 60 - 1000 = 2060
    const roomsRes = await request(app)
      .get('/api/rooms')
      .set('Authorization', `Bearer ${recToken}`);
    assert.equal(roomsRes.status, 200);
    const room305 = roomsRes.body.data.find((r) => r._id === room305Id);
    assert.ok(room305?.currentStayId?.billing);
    assert.equal(room305.currentStayId.billing.additionalChargesTotal, 60);
    assert.equal(room305.currentStayId.billing.paidAmount, 1000);
    assert.equal(room305.currentStayId.billing.balanceDue, 2060);

    // Mid-stay payment of ₹560 -> remaining due should be ₹1500
    const midPay = await request(app)
      .post('/api/accounting')
      .set('Authorization', `Bearer ${recToken}`)
      .send({
        stayId,
        payerName: 'Suresh Iyer',
        payerPhone: '9845001122',
        type: 'room_charge',
        direction: 'received',
        amount: 560,
        paymentMethod: 'upi',
        referenceNumber: 'MID-560',
      });
    assert.equal(midPay.status, 201, midPay.text);

    const folioRes = await request(app)
      .get(`/api/stays/${stayId}/folio`)
      .set('Authorization', `Bearer ${saToken}`);
    assert.equal(folioRes.status, 200);
    assert.equal(folioRes.body.data.summary.paidAmount, 1560);
    assert.equal(folioRes.body.data.summary.balanceDue, 1500);
    assert.equal(folioRes.body.data.additionalCharges.length, 2);
    assert.equal(folioRes.body.data.payments.length, 2);

    // Check-out with final settlement of ₹1500
    const coRes = await request(app)
      .post(`/api/stays/${stayId}/check-out`)
      .set('Authorization', `Bearer ${recToken}`)
      .send({ paymentAmount: 1500, paymentMethod: 'card', paymentReference: 'CO-FINAL' });
    assert.equal(coRes.status, 200, coRes.text);
    assert.equal(coRes.body.data.payment.amount, 1500);

    const settledFolio = await request(app)
      .get(`/api/stays/${stayId}/folio`)
      .set('Authorization', `Bearer ${saToken}`);
    assert.equal(settledFolio.status, 200);
    assert.equal(settledFolio.body.data.summary.paidAmount, 3060);
    assert.equal(settledFolio.body.data.summary.balanceDue, 0);

    // Regression: 2-room booking with whole-booking discount -> Room 1 check-in -> Room 2 cancelled -> Room 1 folio reconciles discount & dues
    const discBk = await request(app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${recToken}`)
      .send({
        source: 'direct',
        guestName: 'Booking Discount Guest',
        guestPhone: '9800112233',
        checkInAt: new Date().toISOString(),
        checkOutAt: new Date(Date.now() + 86400000).toISOString(),
        discountAmount: 400,
        advanceAmount: 4600,
        rooms: [{ roomType: 'Standard' }, { roomType: 'Deluxe' }],
      });
    assert.equal(discBk.status, 201, discBk.text);
    const bkData = discBk.body.data;

    const freeStd = await request(app)
      .post('/api/rooms')
      .set('Authorization', `Bearer ${mgrToken}`)
      .send({ roomNumber: '306', floor: 3, type: 'Standard', ratePerNight: 2200 });
    assert.equal(freeStd.status, 201, freeStd.text);

    const allocOne = await request(app)
      .post(`/api/bookings/${bkData._id}/rooms/${bkData.rooms[0]._id}/allocate`)
      .set('Authorization', `Bearer ${recToken}`)
      .send({ roomId: freeStd.body.data._id });
    assert.equal(allocOne.status, 200, allocOne.text);

    const ciOne = await request(app)
      .post(`/api/bookings/${bkData._id}/rooms/${bkData.rooms[0]._id}/check-in`)
      .set('Authorization', `Bearer ${recToken}`)
      .send({ guests: [{ name: 'Booking Discount Guest', phone: '9800112233' }] });
    assert.equal(ciOne.status, 201, ciOne.text);
    const bkStayId = ciOne.body.data.stay._id;

    // Cancel Room 2 -> net booking becomes 2200 - 400 = 1800 -> refund 2800
    const cancelTwo = await request(app)
      .post(`/api/bookings/${bkData._id}/rooms/${bkData.rooms[1]._id}/cancel`)
      .set('Authorization', `Bearer ${recToken}`)
      .send({ reason: 'Second guest cancelled' });
    assert.equal(cancelTwo.status, 200, cancelTwo.text);

    const refundOverpay = await request(app)
      .post('/api/accounting')
      .set('Authorization', `Bearer ${recToken}`)
      .send({
        bookingId: bkData._id,
        payerName: 'Booking Discount Guest',
        type: 'refund',
        direction: 'refund',
        amount: 2800,
        paymentMethod: 'cash',
      });
    assert.equal(refundOverpay.status, 201, refundOverpay.text);

    const addTeaToBkStay = await request(app)
      .post('/api/accounting/additional-charge')
      .set('Authorization', `Bearer ${recToken}`)
      .send({ stayId: bkStayId, description: 'Tea / Coffee', amount: 40 });
    assert.equal(addTeaToBkStay.status, 201, addTeaToBkStay.text);

    const reconciledFolio = await request(app)
      .get(`/api/stays/${bkStayId}/folio`)
      .set('Authorization', `Bearer ${recToken}`);
    assert.equal(reconciledFolio.status, 200);
    assert.equal(reconciledFolio.body.data.summary.discountAmount, 400);
    assert.equal(reconciledFolio.body.data.summary.netRoomCharges, 1800);
    assert.equal(reconciledFolio.body.data.summary.paidAmount, 1800);
    assert.equal(reconciledFolio.body.data.summary.balanceDue, 40);
  });
});
