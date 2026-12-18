const { z } = require('zod');
const TourSetting = require('../../models/tour/TourSetting');
const TourDestination = require('../../models/tour/TourDestination');
const TourVendor = require('../../models/tour/TourVendor');
const TourHotel = require('../../models/tour/TourHotel');
const TourVehicle = require('../../models/tour/TourVehicle');
const TourActivity = require('../../models/tour/TourActivity');
const TourCustomer = require('../../models/tour/TourCustomer');
const ApiError = require('../../utils/ApiError');
const { logAudit } = require('../../services/auditService');
const { lookupHotelSeasonRate } = require('../../services/tour/pricingService');
const { upsertCustomerByPhone } = require('../../services/tour/leadRoutingService');
const { getVendorSchedule } = require('../../services/tour/vendorAvailabilityService');

const updateSettingsSchema = z.object({
  agencyName: z.string().trim().min(2).optional(),
  phone: z.string().trim().optional(),
  email: z.string().trim().optional(),
  address: z.string().trim().optional(),
  state: z.string().trim().optional(),
  gstin: z.string().trim().optional(),
  sacCode: z.string().trim().optional(),
  defaultGstPercent: z.coerce.number().min(0).max(28).optional(),
  defaultMarkupPercent: z.coerce.number().min(0).max(100).optional(),
  defaultInclusions: z.array(z.string().trim()).optional(),
  defaultExclusions: z.array(z.string().trim()).optional(),
  defaultTerms: z.string().trim().optional(),
  defaultCancellationPolicy: z.string().trim().optional(),
  whatsappAutoReplyEnabled: z.boolean().optional(),
  whatsappAutoReplyText: z.string().trim().optional(),
});

async function getSettings(req, res, next) {
  try {
    const config = await TourSetting.getConfig();
    res.json({ success: true, data: config });
  } catch (err) {
    next(err);
  }
}

async function updateSettings(req, res, next) {
  try {
    const config = await TourSetting.getConfig();
    Object.assign(config, req.body, { updatedBy: req.user._id });
    await config.save();
    await logAudit({
      actor: req.user,
      action: 'TOUR_UPDATE_SETTINGS',
      entityType: 'TourSetting',
      entityId: config._id,
      summary: `${req.user.name} updated Tour & Travels settings (GST ${config.defaultGstPercent}%)`,
      ipAddress: req.ip,
    });
    res.json({ success: true, data: config });
  } catch (err) {
    next(err);
  }
}

// Destinations
const destinationSchema = z.object({
  name: z.string().trim().min(2),
  state: z.string().trim().min(2),
  country: z.string().trim().optional().default('India'),
  bestSeason: z.string().trim().optional().default(''),
  highlights: z.string().trim().optional().default(''),
  isActive: z.boolean().optional().default(true),
});

async function listDestinations(req, res, next) {
  try {
    const items = await TourDestination.find().sort({ name: 1 });
    res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
}

async function createDestination(req, res, next) {
  try {
    const item = await TourDestination.create({ ...req.body, createdBy: req.user._id });
    res.status(201).json({ success: true, data: item });
  } catch (err) {
    next(err);
  }
}

async function updateDestination(req, res, next) {
  try {
    const item = await TourDestination.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!item) throw new ApiError(404, 'Destination not found');
    res.json({ success: true, data: item });
  } catch (err) {
    next(err);
  }
}

// Tour Vendors (Suppliers)
const vendorSchema = z.object({
  code: z.string().trim().optional(),
  name: z.string().trim().min(2),
  category: z.enum(['hotel', 'transport', 'guide', 'dmc', 'activity_operator', 'other']),
  contactPerson: z.string().trim().optional().default(''),
  phone: z.string().trim().optional().default(''),
  email: z.string().trim().optional().default(''),
  city: z.string().trim().optional().default(''),
  gstNumber: z.string().trim().optional().default(''),
  bankDetails: z.string().trim().optional().default(''),
  notes: z.string().trim().optional().default(''),
  isActive: z.boolean().optional().default(true),
});

async function listTourVendors(req, res, next) {
  try {
    const filter = {};
    if (req.query.category) filter.category = req.query.category;
    const items = await TourVendor.find(filter).sort({ name: 1 });
    res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
}

async function createTourVendor(req, res, next) {
  try {
    let code = req.body.code?.toUpperCase();
    if (!code) {
      const count = await TourVendor.countDocuments();
      code = `TV-${String(count + 1).padStart(3, '0')}`;
    }
    const item = await TourVendor.create({ ...req.body, code, createdBy: req.user._id });
    res.status(201).json({ success: true, data: item });
  } catch (err) {
    next(err);
  }
}

async function updateTourVendor(req, res, next) {
  try {
    const item = await TourVendor.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!item) throw new ApiError(404, 'Tour supplier not found');
    res.json({ success: true, data: item });
  } catch (err) {
    next(err);
  }
}

async function getTourVendorSchedule(req, res, next) {
  try {
    const data = await getVendorSchedule({
      from: req.query.from,
      to: req.query.to,
      category: req.query.category,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

// Hotels & Season Rates
const hotelSchema = z.object({
  destinationId: z.string().min(1),
  vendorId: z.string().optional().nullable(),
  name: z.string().trim().min(2),
  starRating: z.coerce.number().int().min(1).max(5).optional().default(3),
  address: z.string().trim().optional().default(''),
  phone: z.string().trim().optional().default(''),
  email: z.string().trim().optional().default(''),
  isActive: z.boolean().optional().default(true),
});

const hotelRateSchema = z.object({
  roomCategory: z.string().trim().min(1),
  mealPlan: z.enum(['EP', 'CP', 'MAP', 'AP']).default('MAP'),
  seasonName: z.string().trim().optional().default('Standard'),
  validFrom: z.string().min(1),
  validTo: z.string().min(1),
  baseRatePerNight: z.coerce.number().min(0),
  extraBedRate: z.coerce.number().min(0).optional().default(0),
  childRate: z.coerce.number().min(0).optional().default(0),
});

async function listHotels(req, res, next) {
  try {
    const filter = {};
    if (req.query.destinationId) filter.destinationId = req.query.destinationId;
    const items = await TourHotel.find(filter)
      .populate('destinationId', 'name state')
      .populate('vendorId', 'name code')
      .sort({ name: 1 });
    res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
}

async function createHotel(req, res, next) {
  try {
    const item = await TourHotel.create({ ...req.body, createdBy: req.user._id });
    res.status(201).json({ success: true, data: item });
  } catch (err) {
    next(err);
  }
}

async function addHotelRate(req, res, next) {
  try {
    const hotel = await TourHotel.findById(req.params.id);
    if (!hotel) throw new ApiError(404, 'Partner hotel not found');
    hotel.seasonRates.push({
      ...req.body,
      validFrom: new Date(req.body.validFrom),
      validTo: new Date(req.body.validTo),
    });
    await hotel.save();
    res.status(201).json({ success: true, data: hotel });
  } catch (err) {
    next(err);
  }
}

async function removeHotelRate(req, res, next) {
  try {
    const hotel = await TourHotel.findById(req.params.id);
    if (!hotel) throw new ApiError(404, 'Partner hotel not found');
    const rate = hotel.seasonRates.id(req.params.rateId);
    if (!rate) throw new ApiError(404, 'Rate slab not found');
    rate.deleteOne();
    await hotel.save();
    res.json({ success: true, data: hotel });
  } catch (err) {
    next(err);
  }
}

async function lookupHotelRate(req, res, next) {
  try {
    const hotel = await TourHotel.findById(req.params.id);
    if (!hotel) throw new ApiError(404, 'Partner hotel not found');
    const rate = lookupHotelSeasonRate(
      hotel,
      req.query.roomCategory,
      req.query.mealPlan,
      req.query.travelDate
    );
    res.json({ success: true, data: rate });
  } catch (err) {
    next(err);
  }
}

// Vehicles
const vehicleSchema = z.object({
  name: z.string().trim().min(2),
  vehicleType: z.enum(['sedan', 'suv', 'tempo_traveller', 'bus', 'volvo', 'other']).default('suv'),
  capacity: z.coerce.number().int().min(1).default(4),
  vendorId: z.string().optional().nullable(),
  rateType: z.enum(['per_day', 'per_km', 'fixed_route']).default('per_day'),
  baseRate: z.coerce.number().min(0),
  driverAllowancePerDay: z.coerce.number().min(0).optional().default(0),
  notes: z.string().trim().optional().default(''),
  isActive: z.boolean().optional().default(true),
});

async function listVehicles(req, res, next) {
  try {
    const items = await TourVehicle.find().populate('vendorId', 'name code').sort({ name: 1 });
    res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
}

async function createVehicle(req, res, next) {
  try {
    const item = await TourVehicle.create({ ...req.body, createdBy: req.user._id });
    res.status(201).json({ success: true, data: item });
  } catch (err) {
    next(err);
  }
}

// Activities
const activitySchema = z.object({
  destinationId: z.string().min(1),
  vendorId: z.string().optional().nullable(),
  title: z.string().trim().min(2),
  category: z.enum(['sightseeing', 'adventure', 'transfer', 'ticket', 'guide', 'other']).default('sightseeing'),
  pricingBasis: z.enum(['per_person', 'per_group']).default('per_person'),
  costPrice: z.coerce.number().min(0),
  durationHours: z.coerce.number().min(0.5).optional().default(3),
  description: z.string().trim().optional().default(''),
  isActive: z.boolean().optional().default(true),
});

async function listActivities(req, res, next) {
  try {
    const filter = {};
    if (req.query.destinationId) filter.destinationId = req.query.destinationId;
    const items = await TourActivity.find(filter)
      .populate('destinationId', 'name state')
      .populate('vendorId', 'name code')
      .sort({ title: 1 });
    res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
}

async function createActivity(req, res, next) {
  try {
    const item = await TourActivity.create({ ...req.body, createdBy: req.user._id });
    res.status(201).json({ success: true, data: item });
  } catch (err) {
    next(err);
  }
}

// Tour Customers
async function listCustomers(req, res, next) {
  try {
    const { search } = req.query;
    const filter = {};
    if (search) {
      const rx = new RegExp(search.trim(), 'i');
      filter.$or = [{ name: rx }, { phone: rx }, { email: rx }, { city: rx }];
    }
    const items = await TourCustomer.find(filter).sort({ createdAt: -1 }).limit(100);
    res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
}

async function createOrUpdateCustomer(req, res, next) {
  try {
    const result = await upsertCustomerByPhone({ ...req.body, actorId: req.user._id });
    res.status(result.created ? 201 : 200).json({ success: true, data: result.customer });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  updateSettingsSchema,
  destinationSchema,
  vendorSchema,
  hotelSchema,
  hotelRateSchema,
  vehicleSchema,
  activitySchema,
  getSettings,
  updateSettings,
  listDestinations,
  createDestination,
  updateDestination,
  listTourVendors,
  createTourVendor,
  updateTourVendor,
  getTourVendorSchedule,
  listHotels,
  createHotel,
  addHotelRate,
  removeHotelRate,
  lookupHotelRate,
  listVehicles,
  createVehicle,
  listActivities,
  createActivity,
  listCustomers,
  createOrUpdateCustomer,
};
