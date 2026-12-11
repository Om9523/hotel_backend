/**
 * Format a Date object into YYYY-MM-DD in local server timezone (or IST-safe helper).
 */
function toDateString(date = new Date()) {
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function toMonthString(date = new Date()) {
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/**
 * Parse "HH:mm" into total minutes from midnight (0 - 1439).
 */
function parseTimeToMinutes(timeStr) {
  const [h, m] = String(timeStr).split(':').map(Number);
  return h * 60 + m;
}

/**
 * Enumerate all YYYY-MM-DD strings between fromDate and toDate inclusive.
 */
function enumerateDates(fromDate, toDate) {
  const dates = [];
  const start = new Date(fromDate);
  start.setHours(0, 0, 0, 0);
  const end = new Date(toDate);
  end.setHours(0, 0, 0, 0);

  const cur = new Date(start);
  while (cur <= end) {
    dates.push(toDateString(cur));
    cur.setDate(cur.getDate() + 1);
  }
  return dates;
}

/**
 * Get number of days in a YYYY-MM month string.
 */
function getDaysInMonth(monthStr) {
  const [year, month] = monthStr.split('-').map(Number);
  return new Date(year, month, 0).getDate();
}

module.exports = {
  toDateString,
  toMonthString,
  parseTimeToMinutes,
  enumerateDates,
  getDaysInMonth,
};
