const PDFDocument = require('pdfkit');
const Employee = require('../models/Employee');
const Attendance = require('../models/Attendance');
const Salary = require('../models/Salary');
const Setting = require('../models/Setting');
const ApiError = require('../utils/ApiError');
const { ensureEmployeesForAllStaff } = require('./employeeSyncService');

/**
 * Compute or refresh draft monthly salary records for all active employees & managers.
 * Skips finalized records because finalized months are locked.
 */
async function calculateMonthlySalaries(month) {
  await ensureEmployeesForAllStaff();

  const existingFinalized = await Salary.findOne({ month, status: 'finalized' });
  if (existingFinalized) {
    // Month is locked; return existing records untouched
    return Salary.find({ month })
      .populate('employeeId', 'employeeCode name department mobile')
      .populate('finalizedBy editedBy', 'name employeeCode')
      .sort({ 'employeeId.name': 1 });
  }

  const config = await Setting.getConfig();
  const employees = await Employee.find({ isActive: true });
  const monthRecords = await Attendance.find({ date: new RegExp(`^${month}`) });
  const existingDrafts = await Salary.find({ month });
  const draftByEmp = new Map(existingDrafts.map((d) => [d.employeeId.toString(), d]));

  const byEmp = {};
  for (const r of monthRecords) {
    const id = r.employeeId.toString();
    if (!byEmp[id]) byEmp[id] = [];
    byEmp[id].push(r);
  }

  for (const emp of employees) {
    const recs = byEmp[emp._id.toString()] || [];
    const onTimeDays = recs.filter((r) => r.status === 'on_time').length;
    const lateDays = recs.filter((r) => r.status === 'late').length;
    const paidLeaveDays = recs.filter((r) => r.status === 'on_leave' && r.isPaidLeave).length;
    const unpaidLeaveDays = recs.filter((r) => r.status === 'on_leave' && !r.isPaidLeave).length;
    const absentDays = recs.filter((r) => r.status === 'absent').length;

    const totalOvertimeMinutes = recs.reduce((sum, r) => sum + (r.overtimeMinutes || 0), 0);
    const overtimeHours = Number((totalOvertimeMinutes / 60).toFixed(2));

    const prev = draftByEmp.get(emp._id.toString());
    const bonusAmount = prev?.bonusAmount || 0;
    const otherDeduction = prev?.otherDeduction || 0;

    // Present days for base pay calculation includes worked days + paid leave + unpaid leave,
    // and unpaidLeaveDays are then explicitly deducted as unpaidLeaveDeduction (zero double-deduction).
    const workedDays = onTimeDays + lateDays;
    const presentDays = workedDays + paidLeaveDays + unpaidLeaveDays;
    const basePay = Math.round(presentDays * emp.dailyRate);

    const overtimePay = Math.round(overtimeHours * config.overtimeRatePerHour);
    const chargeableLates = Math.max(0, lateDays - config.lateFreeCount);
    const lateDeduction = Math.round(chargeableLates * config.lateDeductionAmount);
    const unpaidLeaveDeduction = Math.round(unpaidLeaveDays * emp.dailyRate);

    const netSalary = Math.max(
      0,
      Math.round(
        basePay + overtimePay + bonusAmount - lateDeduction - unpaidLeaveDeduction - otherDeduction
      )
    );

    await Salary.findOneAndUpdate(
      { employeeId: emp._id, month },
      {
        employeeId: emp._id,
        userId: emp.userId,
        month,
        dailyRate: emp.dailyRate,
        presentDays,
        onTimeDays,
        lateDays,
        paidLeaveDays,
        unpaidLeaveDays,
        absentDays,
        overtimeHours,
        basePay,
        overtimePay,
        lateDeduction,
        unpaidLeaveDeduction,
        bonusAmount,
        otherDeduction,
        netSalary,
        status: 'draft',
        snapshotSettings: {
          overtimeRatePerHour: config.overtimeRatePerHour,
          lateDeductionPerCount: config.lateDeductionAmount,
          lateFreeCount: config.lateFreeCount,
          standardShiftHours: config.standardShiftHours,
        },
      },
      { upsert: true, new: true }
    );
  }

  return Salary.find({ month })
    .populate('employeeId', 'employeeCode name department mobile')
    .populate('finalizedBy editedBy', 'name employeeCode');
}

/**
 * Generate a printable PDF salary slip buffer for a given Salary record.
 */
async function generateSalarySlipPDF(salaryId) {
  const salary = await Salary.findById(salaryId)
    .populate({
      path: 'employeeId',
      select: 'employeeCode name department mobile joinedAt shiftId',
      populate: { path: 'shiftId', select: 'name startTime endTime' },
    })
    .populate('finalizedBy', 'name employeeCode');

  if (!salary) {
    throw new ApiError(404, 'Salary record not found');
  }

  const config = await Setting.getConfig();
  const emp = salary.employeeId;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Header
    doc.rect(48, 48, 499, 68).fill('#132238');
    doc.fillColor('#D4A853').fontSize(18).text(config.hotelName || 'hotel', 66, 64);
    doc.fillColor('#E2E8F0').fontSize(10).text(`MONTHLY SALARY SLIP — ${salary.month}`, 66, 90);
    doc
      .fillColor(salary.status === 'finalized' ? '#86EFAC' : '#FDE68A')
      .fontSize(10)
      .text(salary.status === 'finalized' ? 'FINALIZED' : 'DRAFT PREVIEW', 430, 76, {
        width: 100,
        align: 'right',
      });

    // Employee Info
    doc.fillColor('#1E293B').fontSize(11).text('Employee Details', 48, 136);
    doc.moveTo(48, 152).lineTo(547, 152).strokeColor('#E5E2DC').stroke();

    doc.fontSize(10).fillColor('#334155');
    doc.text(`Employee Name: ${emp.name}`, 48, 164);
    doc.text(`Employee ID: ${emp.employeeCode}`, 320, 164);
    doc.text(`Department: ${emp.department.toUpperCase()}`, 48, 182);
    doc.text(`Mobile: ${emp.mobile}`, 320, 182);
    doc.text(`Daily Rate: INR ${salary.dailyRate.toLocaleString('en-IN')}`, 48, 200);
    doc.text(
      `Shift: ${emp.shiftId ? `${emp.shiftId.name} (${emp.shiftId.startTime}-${emp.shiftId.endTime})` : '-'}`,
      320,
      200
    );

    // Attendance Summary
    doc.fillColor('#1E293B').fontSize(11).text('Attendance Summary', 48, 236);
    doc.moveTo(48, 252).lineTo(547, 252).strokeColor('#E5E2DC').stroke();

    doc.fontSize(10).fillColor('#334155');
    doc.text(`On-Time Days: ${salary.onTimeDays}`, 48, 264);
    doc.text(`Late Days: ${salary.lateDays}`, 210, 264);
    doc.text(`Paid Leave: ${salary.paidLeaveDays}`, 370, 264);
    doc.text(`Unpaid Leave: ${salary.unpaidLeaveDays}`, 48, 282);
    doc.text(`Absent Days: ${salary.absentDays}`, 210, 282);
    doc.text(`Overtime Hours: ${salary.overtimeHours} hrs`, 370, 282);

    // Earnings & Deductions Table
    doc.fillColor('#1E293B').fontSize(11).text('Earnings & Deductions', 48, 320);
    doc.moveTo(48, 336).lineTo(547, 336).strokeColor('#E5E2DC').stroke();

    const rows = [
      ['Base Pay (Present Days x Daily Rate)', `INR ${salary.basePay.toLocaleString('en-IN')}`],
      ['Overtime Pay', `+ INR ${salary.overtimePay.toLocaleString('en-IN')}`],
      ...(salary.bonusAmount > 0
        ? [['Bonus / Allowance', `+ INR ${salary.bonusAmount.toLocaleString('en-IN')}`]]
        : []),
      ['Late Deduction', `- INR ${salary.lateDeduction.toLocaleString('en-IN')}`],
      ['Unpaid Leave Deduction', `- INR ${salary.unpaidLeaveDeduction.toLocaleString('en-IN')}`],
      ...(salary.otherDeduction > 0
        ? [['Other Deduction', `- INR ${salary.otherDeduction.toLocaleString('en-IN')}`]]
        : []),
    ];

    let y = 348;
    for (const [label, val] of rows) {
      doc.fillColor('#334155').fontSize(10).text(label, 48, y);
      doc.text(val, 380, y, { width: 167, align: 'right' });
      y += 22;
    }

    doc.moveTo(48, y + 6).lineTo(547, y + 6).strokeColor('#132238').lineWidth(1.5).stroke();
    doc
      .fillColor('#132238')
      .fontSize(13)
      .text('Net Payable Salary', 48, y + 18)
      .text(`INR ${salary.netSalary.toLocaleString('en-IN')}`, 360, y + 18, {
        width: 187,
        align: 'right',
      });

    if (salary.adjustmentNote) {
      doc.fillColor('#475569').fontSize(9).text(`Note: ${salary.adjustmentNote}`, 48, y + 48);
    }

    doc
      .fillColor('#64748B')
      .fontSize(9)
      .text(
        `Generated by ${config.hotelName || 'hotel'} Payroll System${salary.finalizedAt
          ? ` · Finalized on ${new Date(salary.finalizedAt).toLocaleDateString('en-IN')}`
          : ''
        }`,
        48,
        y + 72
      );

    doc.end();
  });
}

module.exports = { calculateMonthlySalaries, generateSalarySlipPDF };
