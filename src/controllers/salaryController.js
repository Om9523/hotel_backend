const { z } = require('zod');
const Salary = require('../models/Salary');
const Employee = require('../models/Employee');
const ApiError = require('../utils/ApiError');
const { toMonthString } = require('../utils/dateHelpers');
const { calculateMonthlySalaries, generateSalarySlipPDF } = require('../services/salaryService');
const { logAudit } = require('../services/auditService');

const monthSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM month format'),
});

const editSalarySchema = z.object({
  dailyRate: z.coerce.number().min(0).optional(),
  presentDays: z.coerce.number().min(0).max(31).optional(),
  overtimePay: z.coerce.number().min(0).optional(),
  bonusAmount: z.coerce.number().min(0).optional(),
  lateDeduction: z.coerce.number().min(0).optional(),
  unpaidLeaveDeduction: z.coerce.number().min(0).optional(),
  otherDeduction: z.coerce.number().min(0).optional(),
  adjustmentNote: z.string().trim().max(300).optional(),
  updateEmployeeRate: z.boolean().optional().default(true),
});

async function getMonthlySalaries(req, res, next) {
  try {
    const month = req.query.month || toMonthString(new Date());
    const salaries = await calculateMonthlySalaries(month);
    const isFinalized = salaries.some((s) => s.status === 'finalized');
    res.json({ success: true, data: { month, isFinalized, salaries } });
  } catch (err) {
    next(err);
  }
}

async function getMySalaries(req, res, next) {
  try {
    const currentMonth = toMonthString(new Date());
    await calculateMonthlySalaries(currentMonth);
    const slips = await Salary.find({ userId: req.user._id })
      .populate('employeeId', 'employeeCode name department mobile')
      .populate('finalizedBy editedBy', 'name employeeCode')
      .sort({ month: -1 })
      .limit(12);
    res.json({ success: true, data: slips });
  } catch (err) {
    next(err);
  }
}

async function updateSalaryRecord(req, res, next) {
  try {
    const salary = await Salary.findById(req.params.id).populate('employeeId');
    if (!salary) {
      throw new ApiError(404, 'Salary record not found');
    }
    if (salary.status === 'finalized') {
      throw new ApiError(400, `Salary for ${salary.month} is finalized and locked`);
    }

    const emp = salary.employeeId;
    if (req.user.role === 'manager' && emp?.department === 'manager') {
      throw new ApiError(403, 'Only Super Admin can edit a Manager salary');
    }

    const {
      dailyRate,
      presentDays,
      overtimePay,
      bonusAmount,
      lateDeduction,
      unpaidLeaveDeduction,
      otherDeduction,
      adjustmentNote,
      updateEmployeeRate,
    } = req.body;

    if (dailyRate !== undefined) salary.dailyRate = dailyRate;
    if (presentDays !== undefined) salary.presentDays = presentDays;
    if (overtimePay !== undefined) salary.overtimePay = overtimePay;
    if (bonusAmount !== undefined) salary.bonusAmount = bonusAmount;
    if (lateDeduction !== undefined) salary.lateDeduction = lateDeduction;
    if (unpaidLeaveDeduction !== undefined) salary.unpaidLeaveDeduction = unpaidLeaveDeduction;
    if (otherDeduction !== undefined) salary.otherDeduction = otherDeduction;
    if (adjustmentNote !== undefined) salary.adjustmentNote = adjustmentNote;

    salary.basePay = Math.round(salary.presentDays * salary.dailyRate);
    salary.netSalary = Math.max(
      0,
      Math.round(
        salary.basePay +
          salary.overtimePay +
          (salary.bonusAmount || 0) -
          salary.lateDeduction -
          salary.unpaidLeaveDeduction -
          (salary.otherDeduction || 0)
      )
    );
    salary.isManuallyEdited = true;
    salary.editedBy = req.user._id;
    salary.editedAt = new Date();
    await salary.save();

    if (updateEmployeeRate && dailyRate !== undefined && emp) {
      await Employee.findByIdAndUpdate(emp._id, { dailyRate });
    }

    await logAudit({
      actor: req.user,
      action: 'UPDATE_SALARY',
      entityType: 'Salary',
      entityId: salary._id,
      summary: `${req.user.name} (${req.user.role}) edited ${salary.month} salary for ${emp?.employeeCode || ''} ${emp?.name || ''} -> Net ₹${salary.netSalary}`,
      metadata: req.body,
      ipAddress: req.ip,
    });

    const updated = await Salary.findById(salary._id)
      .populate('employeeId', 'employeeCode name department mobile')
      .populate('finalizedBy editedBy', 'name employeeCode');

    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

async function recalculateSalaries(req, res, next) {
  try {
    const { month } = req.body;
    const finalized = await Salary.findOne({ month, status: 'finalized' });
    if (finalized) {
      throw new ApiError(400, `Salary for ${month} is finalized and locked`);
    }

    const salaries = await calculateMonthlySalaries(month);
    res.json({ success: true, data: { month, isFinalized: false, salaries } });
  } catch (err) {
    next(err);
  }
}

async function finalizeMonth(req, res, next) {
  try {
    const { month } = req.body;
    const already = await Salary.findOne({ month, status: 'finalized' });
    if (already) {
      throw new ApiError(400, `Salary for ${month} is already finalized`);
    }

    await calculateMonthlySalaries(month);
    const now = new Date();
    await Salary.updateMany(
      { month },
      { status: 'finalized', finalizedBy: req.user._id, finalizedAt: now }
    );

    await logAudit({
      actor: req.user,
      action: 'FINALIZE_SALARY_MONTH',
      entityType: 'Salary',
      entityId: month,
      summary: `${req.user.name} finalized and locked payroll for ${month}`,
      ipAddress: req.ip,
    });

    const salaries = await Salary.find({ month })
      .populate('employeeId', 'employeeCode name department mobile')
      .populate('finalizedBy editedBy', 'name employeeCode');

    res.json({ success: true, data: { month, isFinalized: true, salaries } });
  } catch (err) {
    next(err);
  }
}

async function downloadSalarySlip(req, res, next) {
  try {
    const salary = await Salary.findById(req.params.id);
    if (!salary) {
      throw new ApiError(404, 'Salary record not found');
    }
    const isAdminOrMgr = ['super_admin', 'manager'].includes(req.user.role);
    if (!isAdminOrMgr && salary.userId.toString() !== req.user._id.toString()) {
      throw new ApiError(403, 'You can only download your own salary slip');
    }

    const pdfBuffer = await generateSalarySlipPDF(req.params.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="salary-slip-${req.params.id}.pdf"`);
    res.send(pdfBuffer);
  } catch (err) {
    next(err);
  }
}

module.exports = {
  monthSchema,
  editSalarySchema,
  getMonthlySalaries,
  getMySalaries,
  updateSalaryRecord,
  recalculateSalaries,
  finalizeMonth,
  downloadSalarySlip,
};
