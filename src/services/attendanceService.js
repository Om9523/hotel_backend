const { toDateString, parseTimeToMinutes } = require('../utils/dateHelpers');

/**
 * Determine the anchor shift date ("YYYY-MM-DD") and exact scheduled start/end Date objects,
 * properly supporting night shifts that cross midnight (e.g., 22:00 - 06:00).
 */
function resolveShiftWindow(shift, now = new Date()) {
  const startMinutes = parseTimeToMinutes(shift.startTime);
  const endMinutes = parseTimeToMinutes(shift.endTime);
  const crossesMidnight = shift.crossesMidnight || endMinutes <= startMinutes;

  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const anchor = new Date(now);
  anchor.setHours(0, 0, 0, 0);

  // If shift crosses midnight and current time is early morning (within endTime + 2h buffer),
  // this punch belongs to the shift that started yesterday evening.
  if (crossesMidnight && currentMinutes <= endMinutes + 120) {
    anchor.setDate(anchor.getDate() - 1);
  }

  const shiftStart = new Date(anchor);
  shiftStart.setHours(Math.floor(startMinutes / 60), startMinutes % 60, 0, 0);

  const shiftEnd = new Date(anchor);
  if (crossesMidnight) {
    shiftEnd.setDate(shiftEnd.getDate() + 1);
  }
  shiftEnd.setHours(Math.floor(endMinutes / 60), endMinutes % 60, 0, 0);

  return {
    anchorDate: toDateString(anchor),
    shiftStart,
    shiftEnd,
    scheduledMinutes: Math.max(60, Math.round((shiftEnd - shiftStart) / 60000)),
  };
}

/**
 * Evaluate punch-in against shift start + grace period.
 */
function evaluatePunchIn(shift, punchInAt, fallbackGraceMinutes = 15) {
  const { anchorDate, shiftStart, scheduledMinutes } = resolveShiftWindow(shift, punchInAt);
  const grace = shift.graceMinutes ?? fallbackGraceMinutes;
  const lateThreshold = new Date(shiftStart.getTime() + grace * 60000);

  if (punchInAt > lateThreshold) {
    const lateMinutes = Math.max(1, Math.round((punchInAt - shiftStart) / 60000));
    return { anchorDate, status: 'late', lateMinutes, scheduledMinutes };
  }
  return { anchorDate, status: 'on_time', lateMinutes: 0, scheduledMinutes };
}

/**
 * Evaluate working hours and overtime minutes on punch-out.
 */
function evaluatePunchOut(shift, punchInAt, punchOutAt, standardShiftHours = 8) {
  const workingMinutes = Math.max(0, Math.round((punchOutAt - punchInAt) / 60000));
  const { scheduledMinutes } = resolveShiftWindow(shift, punchInAt);
  const baseMinutes = scheduledMinutes || standardShiftHours * 60;
  const overtimeMinutes = Math.max(0, workingMinutes - baseMinutes);
  return { workingMinutes, overtimeMinutes };
}

module.exports = {
  resolveShiftWindow,
  evaluatePunchIn,
  evaluatePunchOut,
};
