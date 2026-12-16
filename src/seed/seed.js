const { connectDB, disconnectDB } = require('../config/db');
const User = require('../models/User');
const Employee = require('../models/Employee');
const Shift = require('../models/Shift');
const Room = require('../models/Room');
const Stay = require('../models/Stay');
const HousekeepingTask = require('../models/HousekeepingTask');
const Attendance = require('../models/Attendance');
const Leave = require('../models/Leave');
const Setting = require('../models/Setting');
const Notification = require('../models/Notification');
const AuditLog = require('../models/AuditLog');
const Vendor = require('../models/Vendor');
const Booking = require('../models/Booking');
const Payment = require('../models/Payment');
const Expense = require('../models/Expense');
const { toDateString } = require('../utils/dateHelpers');
const { seedTourDatabase } = require('../services/tour/tourSeedService');

async function seedDatabase({ silent = false } = {}) {
  const log = (...args) => {
    if (!silent) console.log(...args);
  };

  log('[Seed] Clearing existing collections...');
  await Promise.all([
    User.deleteMany({}),
    Employee.deleteMany({}),
    Shift.deleteMany({}),
    Room.deleteMany({}),
    Stay.deleteMany({}),
    HousekeepingTask.deleteMany({}),
    Attendance.deleteMany({}),
    Leave.deleteMany({}),
    Setting.deleteMany({}),
    Notification.deleteMany({}),
    AuditLog.deleteMany({}),
    Booking.deleteMany({}),
    Vendor.deleteMany({}),
    Payment.deleteMany({}),
    Expense.deleteMany({}),
  ]);

  await Setting.create({
    key: 'hotel_config',
    hotelName: 'hotel',
    defaultCheckOutTime: '11:00',
    lateGraceMinutes: 15,
    lateFreeCount: 2,
    lateDeductionAmount: 150,
    overtimeRatePerHour: 100,
    standardShiftHours: 8,
  });

  // 1. Shifts
  const [morningShift, eveningShift, nightShift] = await Shift.insertMany([
    {
      name: 'Morning Shift',
      code: 'MORN',
      startTime: '07:00',
      endTime: '15:00',
      crossesMidnight: false,
      graceMinutes: 15,
    },
    {
      name: 'Evening Shift',
      code: 'EVEN',
      startTime: '15:00',
      endTime: '23:00',
      crossesMidnight: false,
      graceMinutes: 15,
    },
    {
      name: 'Night Shift',
      code: 'NGHT',
      startTime: '22:00',
      endTime: '06:00',
      crossesMidnight: true,
      graceMinutes: 15,
    },
  ]);

  const defaultPassHash = await User.hashPassword('RajResidency@123');

  // 2. Super Admin & Manager
  const superAdmin = await User.create({
    employeeCode: 'SA-001',
    name: 'Rajeshwar Singh',
    email: 'superadmin@rajresidency.in',
    mobile: '9820000001',
    passwordHash: defaultPassHash,
    role: 'super_admin',
    isActive: true,
    mustChangePassword: false,
  });

  const manager = await User.create({
    employeeCode: 'MGR-001',
    name: 'Vikramaditya Mehta',
    email: 'manager@rajresidency.in',
    mobile: '9820000002',
    passwordHash: defaultPassHash,
    role: 'manager',
    isActive: true,
    mustChangePassword: false,
    createdBy: superAdmin._id,
  });

  await Employee.create({
    userId: manager._id,
    employeeCode: manager.employeeCode,
    name: manager.name,
    mobile: manager.mobile,
    department: 'manager',
    shiftId: morningShift._id,
    dailyRate: 1800,
    leaveBalance: 14,
    isActive: true,
  });

  // 3. Employees
  const staffDefs = [
    {
      code: 'REC-001',
      name: 'Ananya Deshmukh',
      mobile: '9820100101',
      email: 'ananya@rajresidency.in',
      role: 'reception',
      shift: morningShift._id,
      dailyRate: 950,
      leaveBalance: 14,
    },
    {
      code: 'REC-002',
      name: 'Rohan Kulkarni',
      mobile: '9820100102',
      email: 'rohan@rajresidency.in',
      role: 'reception',
      shift: eveningShift._id,
      dailyRate: 900,
      leaveBalance: 12,
    },
    {
      code: 'HKP-001',
      name: 'Sunita Devi',
      mobile: '9820200201',
      email: 'sunita@rajresidency.in',
      role: 'housekeeping',
      shift: morningShift._id,
      dailyRate: 650,
      leaveBalance: 12,
    },
    {
      code: 'HKP-002',
      name: 'Mahesh Yadav',
      mobile: '9820200202',
      email: 'mahesh@rajresidency.in',
      role: 'housekeeping',
      shift: morningShift._id,
      dailyRate: 650,
      leaveBalance: 10,
    },
    {
      code: 'HKP-003',
      name: 'Kavita Pawar',
      mobile: '9820200203',
      email: 'kavita@rajresidency.in',
      role: 'housekeeping',
      shift: eveningShift._id,
      dailyRate: 680,
      leaveBalance: 12,
    },
    {
      code: 'KIT-001',
      name: 'Suresh Nair',
      mobile: '9820300301',
      email: 'suresh@rajresidency.in',
      role: 'kitchen',
      shift: morningShift._id,
      dailyRate: 850,
      leaveBalance: 12,
    },
    {
      code: 'KIT-002',
      name: 'Deepak Verma',
      mobile: '9820300302',
      email: 'deepak@rajresidency.in',
      role: 'kitchen',
      shift: nightShift._id,
      dailyRate: 900,
      leaveBalance: 11,
    },
  ];

  const createdEmployees = [];
  for (const s of staffDefs) {
    const user = await User.create({
      employeeCode: s.code,
      name: s.name,
      email: s.email,
      mobile: s.mobile,
      passwordHash: defaultPassHash,
      role: s.role,
      isActive: true,
      mustChangePassword: false,
      createdBy: manager._id,
    });
    const emp = await Employee.create({
      userId: user._id,
      employeeCode: s.code,
      name: s.name,
      mobile: s.mobile,
      department: s.role,
      shiftId: s.shift,
      dailyRate: s.dailyRate,
      leaveBalance: s.leaveBalance,
      isActive: true,
    });
    createdEmployees.push({ user, emp });
  }

  // 4. Rooms (101-112 Floor 1, 201-212 Floor 2)
  const roomsPayload = [];
  for (let i = 1; i <= 12; i++) {
    const num = `1${String(i).padStart(2, '0')}`;
    const type = i <= 6 ? 'Standard' : i <= 10 ? 'Deluxe' : 'Executive';
    const rate = type === 'Standard' ? 2200 : type === 'Deluxe' ? 3200 : 4200;
    roomsPayload.push({
      roomNumber: num,
      floor: 1,
      type,
      ratePerNight: rate,
      status: 'available',
    });
  }
  for (let i = 1; i <= 12; i++) {
    const num = `2${String(i).padStart(2, '0')}`;
    const type = i <= 5 ? 'Deluxe' : i <= 10 ? 'Executive' : 'Suite';
    const rate = type === 'Deluxe' ? 3400 : type === 'Executive' ? 4500 : 6500;
    roomsPayload.push({
      roomNumber: num,
      floor: 2,
      type,
      ratePerNight: rate,
      status: 'available',
    });
  }
  const rooms = await Room.insertMany(roomsPayload);
  const byNumber = Object.fromEntries(rooms.map((r) => [r.roomNumber, r]));

  // Seed sample Occupied stays
  const receptionUser = createdEmployees[0].user;
  const hkUser = createdEmployees[2].user;
  const tomorrow11 = new Date();
  tomorrow11.setDate(tomorrow11.getDate() + 1);
  tomorrow11.setHours(11, 0, 0, 0);

  const sampleStays = [
    { roomNum: '101', guestName: 'Arjun & Priya Malhotra', guestPhone: '9811122334', guestCount: 2 },
    { roomNum: '104', guestName: 'Dr. Siddharth Joshi', guestPhone: '9822334455', guestCount: 1 },
    { roomNum: '107', guestName: 'Meera Krishnan', guestPhone: '9845011223', guestCount: 2 },
    { roomNum: '201', guestName: 'Harshvardhan Patel', guestPhone: '9898012345', guestCount: 2 },
    { roomNum: '208', guestName: 'Neha & Karan Oberoi', guestPhone: '9810099887', guestCount: 2 },
    { roomNum: '211', guestName: 'Ratanlal Agarwal Family', guestPhone: '9833044556', guestCount: 4 },
  ];

  for (const s of sampleStays) {
    const rm = byNumber[s.roomNum];
    const stay = await Stay.create({
      roomId: rm._id,
      guestName: s.guestName,
      guestPhone: s.guestPhone,
      guestCount: s.guestCount,
      checkInAt: new Date(Date.now() - 8 * 3600 * 1000),
      expectedCheckOutAt: tomorrow11,
      status: 'active',
      checkedInBy: receptionUser._id,
    });
    rm.status = 'occupied';
    rm.currentStayId = stay._id;
    await rm.save();
  }

  // Seed 2 rooms in Cleaning with pending tasks & 1 Out of Order
  for (const roomNum of ['103', '204']) {
    const rm = byNumber[roomNum];
    const task = await HousekeepingTask.create({
      roomId: rm._id,
      status: 'pending',
      submissionCycle: 1,
    });
    rm.status = 'cleaning';
    rm.currentTaskId = task._id;
    await rm.save();

    await Notification.create({
      targetRole: 'housekeeping',
      type: 'cleaning_task_created',
      title: `Room ${roomNum} needs cleaning`,
      message: `Room ${roomNum} is ready for housekeeping and 5-photo verification.`,
      entityType: 'HousekeepingTask',
      entityId: String(task._id),
    });
  }

  byNumber['112'].status = 'out_of_order';
  byNumber['112'].notes = 'AC compressor servicing scheduled';
  await byNumber['112'].save();

  // 5. Attendance sample records for past 5 days
  const today = new Date();
  for (let offset = 1; offset <= 5; offset++) {
    const d = new Date(today);
    d.setDate(d.getDate() - offset);
    const dateStr = toDateString(d);

    for (let idx = 0; idx < createdEmployees.length; idx++) {
      const { emp, user } = createdEmployees[idx];
      const isLate = (idx + offset) % 5 === 0;
      const pIn = new Date(d);
      pIn.setHours(7, isLate ? 28 : 2, 0, 0);
      const pOut = new Date(d);
      pOut.setHours(15, offset === 2 && idx === 2 ? 45 : 10, 0, 0);

      const workingMinutes = Math.round((pOut - pIn) / 60000);
      const overtimeMinutes = Math.max(0, workingMinutes - 480);

      await Attendance.create({
        employeeId: emp._id,
        userId: user._id,
        shiftId: emp.shiftId,
        date: dateStr,
        punchInAt: pIn,
        punchOutAt: pOut,
        status: isLate ? 'late' : 'on_time',
        lateMinutes: isLate ? 28 : 0,
        workingMinutes,
        overtimeMinutes,
      });
    }
  }

  // 6. Pending Leave Requests
  const nextWeek = new Date();
  nextWeek.setDate(nextWeek.getDate() + 3);
  const nextWeekEnd = new Date();
  nextWeekEnd.setDate(nextWeekEnd.getDate() + 4);

  const leaveReq = await Leave.create({
    employeeId: createdEmployees[2].emp._id,
    userId: hkUser._id,
    fromDate: toDateString(nextWeek),
    toDate: toDateString(nextWeekEnd),
    daysCount: 2,
    type: 'casual',
    reason: 'Family function in hometown',
    status: 'pending',
  });

  await Notification.create({
    targetRole: 'manager',
    type: 'leave_requested',
    title: `Leave request from ${createdEmployees[2].emp.name}`,
    message: `${createdEmployees[2].emp.name} requested 2 day(s) casual leave.`,
    entityType: 'Leave',
    entityId: String(leaveReq._id),
  });

  await AuditLog.create({
    actorId: superAdmin._id,
    actorName: superAdmin.name,
    actorRole: 'super_admin',
    action: 'SYSTEM_SEEDED',
    entityType: 'System',
    summary: 'Initial hotel data seeded (24 rooms, 7 staff, 3 shifts)',
  });

  log('[Seed] Done! Accounts (Password: RajResidency@123):');
  log('  Super Admin : SA-001 / superadmin@rajresidency.in');
  log('  Manager     : MGR-001 / manager@rajresidency.in');
  log('  Reception   : REC-001 / REC-002 (Ananya, Rohan)');
  log('  Housekeeping: HKP-001 / HKP-002 / HKP-003 (Sunita, Mahesh, Kavita)');
  log('  Kitchen     : KIT-001 / KIT-002 (Suresh, Deepak)');

  const travelVendor = await Vendor.create({
    name: 'Shree Tours & Travels', code: 'SHREE-01', type: 'travel_agency',
    contactPerson: 'Amit Sharma', phone: '9876501234', email: 'amit@shreetours.example',
    commissionPercent: 8, isActive: true, createdBy: superAdmin._id,
  });
  const otaVendor = await Vendor.create({
    name: 'StayEasy Booking', code: 'STAYEASY-01', type: 'ota',
    contactPerson: 'Support Desk', phone: '1800123456', commissionPercent: 12,
    isActive: true, createdBy: superAdmin._id,
  });

  const futureCheckIn = new Date();
  futureCheckIn.setDate(futureCheckIn.getDate() + 3);
  futureCheckIn.setHours(14, 0, 0, 0);
  const futureCheckOut = new Date(futureCheckIn);
  futureCheckOut.setDate(futureCheckOut.getDate() + 2);

  const travelBooking = await Booking.create({
    bookingNumber: 'BK-DEMO-TRAVEL-001',
    source: 'vendor',
    vendorId: travelVendor._id,
    vendorReference: 'STT-45821',
    guestName: 'Rohit Kumar Family',
    guestPhone: '9812345678',
    guestCount: 6,
    checkInAt: futureCheckIn,
    checkOutAt: futureCheckOut,
    status: 'confirmed',
    advanceAmount: 12000,
    paymentStatus: 'partial',
    rooms: [
      { roomType: 'Deluxe', guestName: 'Rohit Kumar', guestPhone: '9812345678', guestCount: 2, roomId: byNumber['102']._id, status: 'allocated', ratePerNight: byNumber['102'].ratePerNight },
      { roomType: 'Deluxe', guestName: 'Anita Kumar', guestPhone: '9812345679', guestCount: 2, roomId: byNumber['105']._id, status: 'allocated', ratePerNight: byNumber['105'].ratePerNight },
      { roomType: 'Standard', guestName: 'Family Member', guestPhone: '', guestCount: 2, status: 'pending' },
    ],
    createdBy: superAdmin._id,
  });

  const directBooking = await Booking.create({
    bookingNumber: 'BK-DEMO-DIRECT-001',
    source: 'direct',
    guestName: 'Sonal Bhatia', guestPhone: '9899123456', guestCount: 2,
    checkInAt: futureCheckIn, checkOutAt: futureCheckOut, status: 'tentative',
    advanceAmount: 5000, paymentStatus: 'paid',
    rooms: [{ roomType: 'Suite', guestName: 'Sonal Bhatia', guestPhone: '9899123456', guestCount: 2, status: 'pending' }],
    createdBy: superAdmin._id,
  });

  await Payment.create([
    {
      receiptNumber: 'RCPT-DEMO-TRAVEL-001', bookingId: travelBooking._id, vendorId: travelVendor._id,
      payerName: 'Rohit Kumar Family', payerPhone: '9812345678', type: 'advance', direction: 'received',
      amount: 12000, paymentMethod: 'upi', referenceNumber: 'UPI-DEMO-45821', paidAt: new Date(),
      receivedBy: superAdmin._id,
    },
    {
      receiptNumber: 'RCPT-DEMO-DIRECT-001', bookingId: directBooking._id,
      payerName: 'Sonal Bhatia', payerPhone: '9899123456', type: 'advance', direction: 'received',
      amount: 5000, paymentMethod: 'cash', paidAt: new Date(), receivedBy: superAdmin._id,
    },
  ]);

  await Expense.create([
    { expenseNumber: 'EXP-DEMO-WATER-001', category: 'water_bottle', description: 'Guest room water bottle supply', amount: 1800, paymentMethod: 'cash', expenseDate: new Date(), recordedBy: superAdmin._id },
    { expenseNumber: 'EXP-DEMO-CLEAN-001', category: 'housekeeping', description: 'Laundry and housekeeping supplies', amount: 3200, paymentMethod: 'upi', expenseDate: new Date(), recordedBy: superAdmin._id },
    { expenseNumber: 'EXP-DEMO-UTIL-001', category: 'utilities', description: 'Monthly electricity portion', amount: 8500, paymentMethod: 'bank_transfer', expenseDate: new Date(), recordedBy: superAdmin._id },
  ]);

  // otaVendor is seeded for vendor management and future OTA bookings.
  void otaVendor;

  // Seed 2 rooms in Cleaning with pending tasks & 1 Out of Order
  for (const roomNum of ['103', '204']) {
    const rm = byNumber[roomNum];
    const task = await HousekeepingTask.create({
      roomId: rm._id,
      status: 'pending',
      submissionCycle: 1,
    });
    rm.status = 'cleaning';
    rm.currentTaskId = task._id;
    await rm.save();

    await Notification.create({
      targetRole: 'housekeeping',
      type: 'cleaning_task_created',
      title: `Room ${roomNum} needs cleaning`,
      message: `Room ${roomNum} is ready for housekeeping and 5-photo verification.`,
      entityType: 'HousekeepingTask',
      entityId: String(task._id),
    });
  }

  byNumber['112'].status = 'out_of_order';
  byNumber['112'].notes = 'AC compressor servicing scheduled';
  await byNumber['112'].save();

  await seedTourDatabase({ silent });
}

if (require.main === module) {
  connectDB()
    .then(() => seedDatabase())
    .then(() => disconnectDB())
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[Seed] Failed:', err);
      process.exit(1);
    });
}

module.exports = { seedDatabase };
