const { z } = require('zod');
const Salary = require('../models/Salary');
const ApiError = require('../utils/ApiError');
const { toMonthString } = require('../utils/dateHelpers');
const { calculateMonthlySalaries, generateSalarySlipPDF } = require('../services/salaryService');
const { logAudit } = require('../services/auditService');

const monthSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM month format'),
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
      .populate('finalizedBy', 'name employeeCode');

    res.json({ success: true, data: { month, isFinalized: true, salaries } });
  } catch (err) {
    next(err);
  }
}

async function downloadSalarySlip(req, res, next) {
  try {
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
  getMonthlySalaries,
  recalculateSalaries,
  finalizeMonth,
  downloadSalarySlip,
};
