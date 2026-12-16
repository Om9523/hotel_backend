const cron = require('node-cron');
const Stay = require('../models/Stay');
const Setting = require('../models/Setting');
const { performCheckOut } = require('../controllers/stayController');
const { calculateMonthlySalaries } = require('./salaryService');
const { toMonthString } = require('../utils/dateHelpers');
const TourBooking = require('../models/tour/TourBooking');
const { createNotification } = require('./notificationService');

let jobsStarted = false;

/**
 * Check active stays whose expectedCheckOutAt has passed and current local time
 * matches/exceeds the hotel's configured defaultCheckOutTime (e.g. 11:00 AM).
 */
async function runAutoCheckOutSweep() {
  try {
    const config = await Setting.getConfig();
    const [hh, mm] = (config.defaultCheckOutTime || '11:00').split(':').map(Number);
    const now = new Date();
    const todayCutoff = new Date(now);
    todayCutoff.setHours(hh, mm, 0, 0);

    // Only auto-checkout stays whose expected checkout is at or before now
    // AND whose expected date/time has passed today's checkout cutoff
    if (now < todayCutoff) return 0;

    const dueStays = await Stay.find({
      status: 'active',
      expectedCheckOutAt: { $lte: now },
    });

    let count = 0;
    for (const stay of dueStays) {
      try {
        await performCheckOut({
          stayId: stay._id,
          actor: null,
          checkOutType: 'auto',
        });
        count += 1;
      } catch (err) {
        console.error(`[Cron] Failed auto checkout for stay ${stay._id}:`, err.message);
      }
    }
    if (count > 0) {
      console.log(`[Cron] Auto checked out ${count} stay(s)`);
    }
    return count;
  } catch (err) {
    console.error('[Cron] Auto checkout sweep error:', err.message);
    return 0;
  }
}

function startCronJobs() {
  if (jobsStarted) return;
  jobsStarted = true;

  // Run every minute to honor dynamically updated defaultCheckOutTime (e.g., 11:00 AM)
  cron.schedule('* * * * *', () => {
    runAutoCheckOutSweep();
  });

  // Month-end / daily salary draft sync at 23:55
  cron.schedule('55 23 * * *', () => {
    const month = toMonthString(new Date());
    calculateMonthlySalaries(month).catch((err) =>
      console.error('[Cron] Salary sync error:', err.message)
    );
  });

  // Daily 09:00 AM pre-trip reminder check for Tour & Travels departures within 48 hours
  cron.schedule('0 9 * * *', async () => {
    try {
      const now = new Date();
      const in48h = new Date(now.getTime() + 48 * 3600000);
      const dueTours = await TourBooking.find({
        status: 'confirmed',
        preTripReminderSentAt: null,
        travelStartDate: { $gte: now, $lte: in48h },
      });
      for (const tb of dueTours) {
        await createNotification({
          recipientId: tb.opsOwnerId || tb.assignedAgentId || null,
          targetRole: 'operations',
          type: 'tour_trip_reminder',
          title: `Upcoming Departure: ${tb.bookingNumber}`,
          message: `${tb.title} departs on ${new Date(tb.travelStartDate).toLocaleDateString('en-IN')}. Confirm driver & vouchers.`,
          entityType: 'TourBooking',
          entityId: tb._id,
        });
        tb.preTripReminderSentAt = now;
        await tb.save();
      }
    } catch (err) {
      console.error('[Cron] Tour pre-trip reminder error:', err.message);
    }
  });

  console.log('[Cron] Scheduled auto-checkout and salary calculation jobs active');
}

module.exports = { startCronJobs, runAutoCheckOutSweep };
