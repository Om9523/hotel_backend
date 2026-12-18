const TourVendor = require('../../models/tour/TourVendor');
const TourVoucher = require('../../models/tour/TourVoucher');
const TourVehicle = require('../../models/tour/TourVehicle');
const ApiError = require('../../utils/ApiError');

const RESOURCE_VENDOR_CATEGORIES = ['transport', 'guide', 'activity_operator'];

function toDateKey(input) {
  if (!input) return null;
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function addDaysToKey(dateKey, days) {
  const d = new Date(`${dateKey}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function normalizeVehicle(val) {
  return String(val || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function normalizePhone(val) {
  const digits = String(val || '').replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

function datesOverlap(startA, endA, startB, endB) {
  if (!startA || !endA || !startB || !endB) return false;
  return startA <= endB && endA >= startB;
}

function formatReadableDate(key) {
  if (!key) return '-';
  return new Date(`${key}T00:00:00.000Z`).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * Load all active (non-cancelled) voucher assignments with normalized date windows,
 * client details, booking info, and location.
 */
async function loadActiveAssignments() {
  const vouchers = await TourVoucher.find({ vendorStatus: { $ne: 'cancelled' } })
    .populate({
      path: 'bookingId',
      select: 'bookingNumber title destinationSummary travelStartDate travelEndDate status customerId',
      populate: { path: 'customerId', select: 'name phone' },
    })
    .populate('vendorId', 'name code category phone city')
    .sort({ serviceDateFrom: 1, createdAt: 1 });

  const assignments = [];
  for (const v of vouchers) {
    const b = v.bookingId;
    if (!b || b.status === 'cancelled') continue;

    const startKey = toDateKey(v.serviceDateFrom || b.travelStartDate);
    const endKey = toDateKey(v.serviceDateTo || v.serviceDateFrom || b.travelEndDate || b.travelStartDate) || startKey;
    if (!startKey || !endKey) continue;

    const safeEnd = endKey < startKey ? startKey : endKey;

    assignments.push({
      voucherId: v._id.toString(),
      voucherNumber: v.voucherNumber,
      serviceType: v.serviceType,
      serviceTitle: v.serviceTitle,
      vendorId: v.vendorId?._id ? v.vendorId._id.toString() : v.vendorId ? v.vendorId.toString() : null,
      vendorName: v.vendorId?.name || 'Direct',
      vendorCategory: v.vendorId?.category || 'other',
      vendorStatus: v.vendorStatus,
      bookingId: b._id.toString(),
      bookingNumber: b.bookingNumber,
      bookingTitle: b.title,
      bookingStatus: b.status,
      clientName: b.customerId?.name || 'Client',
      clientPhone: b.customerId?.phone || '',
      location: v.pickupPoint || v.hotelName || b.destinationSummary || v.serviceTitle,
      pickupPoint: v.pickupPoint || '',
      hotelName: v.hotelName || '',
      driverName: v.driverName || '',
      driverPhone: v.driverPhone || '',
      vehicleNumber: v.vehicleNumber || '',
      startDate: startKey,
      endDate: safeEnd,
      agreedVendorCost: v.agreedVendorCost || 0,
    });
  }
  return assignments;
}

/**
 * Compute the next continuous free date starting from checkFromKey (or after the first overlap).
 */
function computeNextFreeDate(assignments, checkFromKey) {
  let candidate = checkFromKey || toDateKey(new Date());
  const sorted = [...assignments].sort((a, b) => a.startDate.localeCompare(b.startDate));
  for (const a of sorted) {
    if (a.endDate < candidate) continue;
    if (a.startDate <= candidate && candidate <= a.endDate) {
      candidate = addDaysToKey(a.endDate, 1);
    } else if (a.startDate > candidate) {
      break;
    }
  }
  return candidate;
}

function computeNextFreeAfterOverlaps(assignments, overlapping, rangeStart) {
  if (!overlapping.length) return computeNextFreeDate(assignments, rangeStart);
  const firstOverlapStart = [...overlapping]
    .sort((a, b) => a.startDate.localeCompare(b.startDate))[0]
    .startDate;
  const anchor = firstOverlapStart > rangeStart ? firstOverlapStart : rangeStart;
  return computeNextFreeDate(assignments, anchor);
}

/**
 * Build per-driver / per-vehicle dispatch schedule from active cab & guide vouchers
 * so multi-car fleet operators show individual driver/vehicle availability.
 */
function buildDriverVehicleSchedule(allAssignments, rangeStart, rangeEnd, todayKey) {
  const resourceMap = new Map();

  for (const a of allAssignments) {
    if (!['cab', 'guide'].includes(a.serviceType)) continue;
    const vehKey = normalizeVehicle(a.vehicleNumber);
    const phoneKey = normalizePhone(a.driverPhone);
    const nameKey = String(a.driverName || '').trim().toLowerCase();
    if (!vehKey && !phoneKey && !nameKey) continue;

    const key = vehKey ? `VEH:${vehKey}` : phoneKey ? `DRV:${phoneKey}` : `NAME:${nameKey}`;
    if (!resourceMap.has(key)) {
      resourceMap.set(key, {
        key,
        driverName: a.driverName || 'Unassigned Driver',
        driverPhone: a.driverPhone || '',
        vehicleNumber: a.vehicleNumber ? a.vehicleNumber.toUpperCase() : '',
        serviceType: a.serviceType,
        vendorName: a.vendorName,
        assignments: [],
      });
    }
    const entry = resourceMap.get(key);
    if (!entry.driverName && a.driverName) entry.driverName = a.driverName;
    if (!entry.driverPhone && a.driverPhone) entry.driverPhone = a.driverPhone;
    if (!entry.vehicleNumber && a.vehicleNumber) entry.vehicleNumber = a.vehicleNumber.toUpperCase();
    entry.assignments.push(a);
  }

  return Array.from(resourceMap.values())
    .map((item) => {
      const overlapping = item.assignments.filter((a) =>
        datesOverlap(a.startDate, a.endDate, rangeStart, rangeEnd)
      );
      const upcoming = item.assignments.filter((a) => a.endDate >= todayKey);
      const isFreeInRange = overlapping.length === 0;
      return {
        key: item.key,
        driverName: item.driverName,
        driverPhone: item.driverPhone,
        vehicleNumber: item.vehicleNumber,
        serviceType: item.serviceType,
        vendorName: item.vendorName,
        isFreeInRange,
        overlappingCount: overlapping.length,
        overlappingAssignments: overlapping,
        nextFreeDate: computeNextFreeAfterOverlaps(item.assignments, overlapping, rangeStart),
        upcomingAssignments: upcoming,
      };
    })
    .sort((a, b) => Number(a.isFreeInRange) - Number(b.isFreeInRange) || a.driverName.localeCompare(b.driverName));
}

/**
 * Build schedule & availability for Cabs/Transport, Drivers, Vehicles & Guides.
 * Partner hotels/DMCs are excluded by default because hotels have multiple rooms.
 */
async function getVendorSchedule({ from, to, category } = {}) {
  const todayKey = toDateKey(new Date());
  const rangeStart = toDateKey(from) || todayKey;
  const rawEnd = toDateKey(to) || rangeStart;
  const rangeEnd = rawEnd < rangeStart ? rangeStart : rawEnd;

  const vendorFilter = { isActive: true };
  if (category) {
    vendorFilter.category = category;
  } else {
    vendorFilter.category = { $in: RESOURCE_VENDOR_CATEGORIES };
  }

  const [vendors, allAssignments, masterVehicles] = await Promise.all([
    TourVendor.find(vendorFilter).sort({ name: 1 }),
    loadActiveAssignments(),
    TourVehicle.find({ isActive: true }).sort({ name: 1 }).lean(),
  ]);

  const schedule = vendors.map((vendor) => {
    const vid = vendor._id.toString();
    const isMultiInventory = vendor.category === 'hotel' || vendor.category === 'dmc';
    const vendorAssignments = allAssignments.filter((a) => a.vendorId === vid);
    const overlapping = vendorAssignments.filter((a) =>
      datesOverlap(a.startDate, a.endDate, rangeStart, rangeEnd)
    );
    const upcomingOrActive = vendorAssignments.filter((a) => a.endDate >= todayKey);
    const nextFreeDate = isMultiInventory
      ? rangeStart
      : computeNextFreeAfterOverlaps(vendorAssignments, overlapping, rangeStart);

    return {
      vendor: vendor.toObject(),
      isMultiInventory,
      isFreeInRange: isMultiInventory ? true : overlapping.length === 0,
      overlappingCount: overlapping.length,
      overlappingAssignments: overlapping,
      nextFreeDate,
      upcomingAssignments: upcomingOrActive,
      allAssignmentsCount: vendorAssignments.length,
    };
  });

  const driverVehicles = buildDriverVehicleSchedule(allAssignments, rangeStart, rangeEnd, todayKey);

  return {
    rangeStart,
    rangeEnd,
    summary: {
      totalVendors: schedule.length,
      freeCount: schedule.filter((s) => s.isFreeInRange).length,
      bookedCount: schedule.filter((s) => !s.isFreeInRange).length,
      activeAssignmentsCount: allAssignments.filter(
        (a) => a.endDate >= todayKey && a.serviceType !== 'hotel'
      ).length,
      totalDriversTracked: driverVehicles.length,
      driversBusyCount: driverVehicles.filter((d) => !d.isFreeInRange).length,
    },
    vendors: schedule,
    driverVehicles,
    masterVehicles,
  };
}

/**
 * Prevent double-booking / unintended overrides when issuing or updating a voucher.
 */
async function assertNoVoucherConflict({
  excludeVoucherId = null,
  vendorId = null,
  serviceType,
  vendorStatus = 'requested',
  vehicleNumber = '',
  driverPhone = '',
  dateFrom,
  dateTo,
  allowMultipleFromVendor = false,
}) {
  if (vendorStatus === 'cancelled') return;

  const reqStart = toDateKey(dateFrom);
  const reqEnd = toDateKey(dateTo || dateFrom) || reqStart;
  if (!reqStart || !reqEnd) return;
  const safeEnd = reqEnd < reqStart ? reqStart : reqEnd;

  const normVeh = normalizeVehicle(vehicleNumber);
  const normPhone = normalizePhone(driverPhone);
  const targetVendorId = vendorId ? vendorId.toString() : null;

  if (!normVeh && !normPhone && !targetVendorId) return;

  const assignments = await loadActiveAssignments();
  const overlapping = assignments.filter(
    (a) => a.voucherId !== excludeVoucherId && datesOverlap(a.startDate, a.endDate, reqStart, safeEnd)
  );

  // 1. Hard physical conflict: exact same vehicle number
  if (normVeh) {
    const vehConflict = overlapping.find((a) => normalizeVehicle(a.vehicleNumber) === normVeh);
    if (vehConflict) {
      throw new ApiError(
        409,
        `Vehicle ${vehicleNumber} is already assigned to ${vehConflict.clientName} (${vehConflict.bookingNumber}) at ${vehConflict.location} from ${formatReadableDate(vehConflict.startDate)} to ${formatReadableDate(vehConflict.endDate)}.`
      );
    }
  }

  // 2. Hard physical conflict: exact same driver phone
  if (normPhone) {
    const drvConflict = overlapping.find((a) => normalizePhone(a.driverPhone) === normPhone);
    if (drvConflict) {
      throw new ApiError(
        409,
        `Driver (${driverPhone}) is already assigned to ${drvConflict.clientName} (${drvConflict.bookingNumber}) at ${drvConflict.location} from ${formatReadableDate(drvConflict.startDate)} to ${formatReadableDate(drvConflict.endDate)}.`
      );
    }
  }

  // 3. Vendor-level conflict for non-hotel / single-resource assignments
  if (targetVendorId && serviceType !== 'hotel') {
    const sameVendorConflicts = overlapping.filter((a) => a.vendorId === targetVendorId);
    if (sameVendorConflicts.length > 0) {
      const first = sameVendorConflicts[0];
      if (first.vendorCategory === 'hotel' || first.vendorCategory === 'dmc') return;
      if (serviceType === 'guide' || !allowMultipleFromVendor) {
        throw new ApiError(
          409,
          `${first.vendorName} is already booked for ${first.clientName} (${first.bookingNumber}) at ${first.location} (${formatReadableDate(first.startDate)} - ${formatReadableDate(first.endDate)}). Choose a free vendor${serviceType === 'guide' ? '' : ' or confirm a separate vehicle/driver'}.`
        );
      }
    }
  }
}

module.exports = {
  getVendorSchedule,
  assertNoVoucherConflict,
};
