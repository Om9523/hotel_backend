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

describe('Hotel Raj Residency HMS — Full End-to-End API & RBAC Suite', () => {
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

    const allowedRes = await request(app)
      .get('/api/rooms')
      .set('Authorization', `Bearer ${newMgrLogin.accessToken}`);
    assert.equal(allowedRes.status, 200);
  });

  it('Phase 2 & 3: Room Check-in -> Check-out -> Cleaning -> 5-Photo Reject -> Resubmit -> Approve', async () => {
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

    const pOut = await request(app)
      .post('/api/attendance/punch-out')
      .set('Authorization', `Bearer ${kitToken}`)
      .send({});
    assert.equal(pOut.status, 200);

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
});
