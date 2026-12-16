const crypto = require('crypto');
const User = require('../../models/User');
const TourSetting = require('../../models/tour/TourSetting');
const TourDestination = require('../../models/tour/TourDestination');
const TourVendor = require('../../models/tour/TourVendor');
const TourHotel = require('../../models/tour/TourHotel');
const TourVehicle = require('../../models/tour/TourVehicle');
const TourActivity = require('../../models/tour/TourActivity');
const TourItinerary = require('../../models/tour/TourItinerary');
const TourItineraryVersion = require('../../models/tour/TourItineraryVersion');
const { calculateVersionPricing } = require('./pricingService');
const { ingestInboundMessage } = require('./whatsappAdapter');

/**
 * Seed realistic Domestic Indian Tour & Travels master data, staff, and sample inquiries
 * for Sharma Tours & Travels without touching Hotel collections.
 */
async function seedTourDatabase({ silent = false } = {}) {
  const log = (...args) => {
    if (!silent) console.log(...args);
  };

  const existingDest = await TourDestination.countDocuments();
  if (existingDest > 0) {
    return;
  }

  log('[TourSeed] Seeding Sharma Tours & Travels master data & accounts...');

  const settings = await TourSetting.getConfig();
  const defaultHash = await User.hashPassword('RajResidency@123');

  const tourStaffSpecs = [
    {
      employeeCode: 'SLS-001',
      name: 'Priya Sharma',
      mobile: '9871100101',
      email: 'priya.sales@sharmatours.in',
      role: 'sales_agent',
    },
    {
      employeeCode: 'OPS-001',
      name: 'Rohit Verma',
      mobile: '9871100102',
      email: 'rohit.ops@sharmatours.in',
      role: 'operations',
    },
    {
      employeeCode: 'ACC-001',
      name: 'Neha Gupta',
      mobile: '9871100103',
      email: 'neha.accounts@sharmatours.in',
      role: 'accounts',
    },
  ];

  for (const spec of tourStaffSpecs) {
    const exists = await User.findOne({ employeeCode: spec.employeeCode });
    if (!exists) {
      await User.create({
        ...spec,
        passwordHash: defaultHash,
        isActive: true,
        mustChangePassword: false,
      });
    }
  }

  const [kashmir, manali, goa, jaipur, dehradun, kedarnath] = await TourDestination.insertMany([
    { name: 'Kashmir', state: 'Jammu & Kashmir', bestSeason: 'Mar - Oct', highlights: 'Srinagar, Gulmarg, Pahalgam, Dal Lake' },
    { name: 'Manali', state: 'Himachal Pradesh', bestSeason: 'Oct - Jun', highlights: 'Solang Valley, Atal Tunnel, Old Manali' },
    { name: 'Goa', state: 'Goa', bestSeason: 'Nov - Feb', highlights: 'North & South Beaches, Dudhsagar, Cruise' },
    { name: 'Jaipur', state: 'Rajasthan', bestSeason: 'Oct - Mar', highlights: 'Amber Fort, Hawa Mahal, Chokhi Dhani' },
    { name: 'Dehradun', state: 'Uttarakhand', bestSeason: 'Mar - Jun, Sep - Nov', highlights: 'Robbers Cave, Sahastradhara, Mussoorie, Rishikesh' },
    { name: 'Kedarnath', state: 'Uttarakhand', bestSeason: 'May - Oct', highlights: 'Chardham Yatra, Kedarnath Temple, Guptkashi, Sonprayag' },
  ]);

  const [vKashmirHotel, vTransportNorth, vGoaResort, vGuide] = await TourVendor.insertMany([
    { code: 'TV-KASH-01', name: 'Pine View Group of Hotels', category: 'hotel', contactPerson: 'Tariq Lone', phone: '9419001122', city: 'Srinagar' },
    { code: 'TV-TRNS-01', name: 'Himalayan Wheels & Cabs', category: 'transport', contactPerson: 'Manoj Thakur', phone: '9816002233', city: 'Chandigarh' },
    { code: 'TV-GOA-01', name: 'Coastal Palms Beach Resort', category: 'hotel', contactPerson: 'Denzil DSouza', phone: '9822003344', city: 'Calangute' },
    { code: 'TV-GUIDE-01', name: 'Heritage Tour Guides India', category: 'guide', contactPerson: 'Ramesh Joshi', phone: '9829004455', city: 'Jaipur' },
  ]);

  const yearStart = new Date('2026-01-01T00:00:00Z');
  const peakStart = new Date('2026-12-01T00:00:00Z');
  const peakEnd = new Date('2027-01-31T23:59:59Z');
  const yearEnd = new Date('2027-12-31T23:59:59Z');

  const [hSrinagar, hManali, hGoa] = await TourHotel.insertMany([
    {
      destinationId: kashmir._id,
      vendorId: vKashmirHotel._id,
      name: 'Hotel Pine View Srinagar',
      starRating: 4,
      phone: '9419001122',
      seasonRates: [
        { roomCategory: 'Deluxe', mealPlan: 'MAP', seasonName: 'Peak Winter', validFrom: peakStart, validTo: peakEnd, baseRatePerNight: 4200, extraBedRate: 1200, childRate: 800 },
        { roomCategory: 'Deluxe', mealPlan: 'MAP', seasonName: 'Standard', validFrom: yearStart, validTo: yearEnd, baseRatePerNight: 3200, extraBedRate: 1000, childRate: 700 },
      ],
    },
    {
      destinationId: manali._id,
      vendorId: vKashmirHotel._id,
      name: 'Snow Crest Resort Manali',
      starRating: 3,
      phone: '9816005566',
      seasonRates: [
        { roomCategory: 'Super Deluxe', mealPlan: 'MAP', seasonName: 'Winter Peak', validFrom: peakStart, validTo: peakEnd, baseRatePerNight: 3500, extraBedRate: 900, childRate: 600 },
      ],
    },
    {
      destinationId: goa._id,
      vendorId: vGoaResort._id,
      name: 'Coastal Palms Calangute',
      starRating: 4,
      phone: '9822003344',
      seasonRates: [
        { roomCategory: 'Pool View', mealPlan: 'CP', seasonName: 'Peak Season', validFrom: peakStart, validTo: peakEnd, baseRatePerNight: 4500, extraBedRate: 1100, childRate: 700 },
      ],
    },
  ]);

  const [vehInnova, vehTempo] = await TourVehicle.insertMany([
    { name: 'Innova Crysta (AC)', vehicleType: 'suv', capacity: 6, vendorId: vTransportNorth._id, rateType: 'per_day', baseRate: 3200, driverAllowancePerDay: 400 },
    { name: 'Tempo Traveller (12 Seater)', vehicleType: 'tempo_traveller', capacity: 12, vendorId: vTransportNorth._id, rateType: 'per_day', baseRate: 4800, driverAllowancePerDay: 500 },
    { name: 'Swift Dzire Sedan', vehicleType: 'sedan', capacity: 4, vendorId: vTransportNorth._id, rateType: 'per_day', baseRate: 2200, driverAllowancePerDay: 300 },
  ]);

  const [actShikara, actGondola, actSolang, actGoaCruise] = await TourActivity.insertMany([
    { destinationId: kashmir._id, vendorId: vGuide._id, title: 'Dal Lake Shikara Ride (1 Hr)', category: 'sightseeing', pricingBasis: 'per_group', costPrice: 800, durationHours: 1 },
    { destinationId: kashmir._id, vendorId: vGuide._id, title: 'Gulmarg Gondola Phase 1', category: 'adventure', pricingBasis: 'per_person', costPrice: 950, durationHours: 3 },
    { destinationId: manali._id, vendorId: vGuide._id, title: 'Solang Valley Snow Excursion', category: 'sightseeing', pricingBasis: 'per_group', costPrice: 1500, durationHours: 5 },
    { destinationId: goa._id, vendorId: vGoaResort._id, title: 'Mandovi River Sunset Cruise', category: 'sightseeing', pricingBasis: 'per_person', costPrice: 650, durationHours: 2 },
  ]);

  // Create 3 Ready Packages (isTemplate = true)
  const packages = [
    {
      code: 'PKG-KASH-4N5D',
      title: 'Kashmir Paradise 4N/5D',
      destinationIds: [kashmir._id],
      nights: 4,
      daysCount: 5,
      packageCategory: 'Honeymoon',
      highlights: 'Srinagar Houseboat/Hotel, Gulmarg Gondola, Pahalgam Valley',
      days: [
        {
          dayNumber: 1,
          title: 'Arrival Srinagar & Dal Lake Shikara',
          destinationId: kashmir._id,
          summary: 'Airport pickup, hotel check-in and evening Shikara ride on Dal Lake.',
          mealsIncluded: 'Dinner',
          items: [
            { itemType: 'hotel', masterRefId: hSrinagar._id, vendorId: vKashmirHotel._id, title: hSrinagar.name, roomCategory: 'Deluxe', mealPlan: 'MAP', pricingBasis: 'per_group', quantity: 1, unitCost: 4200 },
            { itemType: 'vehicle', masterRefId: vehInnova._id, vendorId: vTransportNorth._id, title: vehInnova.name, pricingBasis: 'per_group', quantity: 1, unitCost: 3600 },
            { itemType: 'activity', masterRefId: actShikara._id, vendorId: vGuide._id, title: actShikara.title, pricingBasis: 'per_group', quantity: 1, unitCost: 800 },
          ],
        },
        {
          dayNumber: 2,
          title: 'Srinagar to Gulmarg Day Excursion',
          destinationId: kashmir._id,
          summary: 'Full day snow excursion to Gulmarg meadows and Gondola ride.',
          mealsIncluded: 'Breakfast & Dinner',
          items: [
            { itemType: 'hotel', masterRefId: hSrinagar._id, vendorId: vKashmirHotel._id, title: hSrinagar.name, roomCategory: 'Deluxe', mealPlan: 'MAP', pricingBasis: 'per_group', quantity: 1, unitCost: 4200 },
            { itemType: 'vehicle', masterRefId: vehInnova._id, vendorId: vTransportNorth._id, title: vehInnova.name, pricingBasis: 'per_group', quantity: 1, unitCost: 3600 },
            { itemType: 'activity', masterRefId: actGondola._id, vendorId: vGuide._id, title: actGondola.title, pricingBasis: 'per_person', quantity: 1, unitCost: 950 },
          ],
        },
        {
          dayNumber: 3,
          title: 'Pahalgam Betaab Valley Excursion',
          destinationId: kashmir._id,
          summary: 'Scenic drive past Pampore saffron fields to Pahalgam.',
          mealsIncluded: 'Breakfast & Dinner',
          items: [
            { itemType: 'hotel', masterRefId: hSrinagar._id, vendorId: vKashmirHotel._id, title: hSrinagar.name, roomCategory: 'Deluxe', mealPlan: 'MAP', pricingBasis: 'per_group', quantity: 1, unitCost: 4200 },
            { itemType: 'vehicle', masterRefId: vehInnova._id, vendorId: vTransportNorth._id, title: vehInnova.name, pricingBasis: 'per_group', quantity: 1, unitCost: 3600 },
          ],
        },
        {
          dayNumber: 4,
          title: 'Mughal Gardens & Local Bazaar',
          destinationId: kashmir._id,
          summary: 'Nishat Bagh, Shalimar Bagh and local handicraft shopping.',
          mealsIncluded: 'Breakfast & Dinner',
          items: [
            { itemType: 'hotel', masterRefId: hSrinagar._id, vendorId: vKashmirHotel._id, title: hSrinagar.name, roomCategory: 'Deluxe', mealPlan: 'MAP', pricingBasis: 'per_group', quantity: 1, unitCost: 4200 },
            { itemType: 'vehicle', masterRefId: vehInnova._id, vendorId: vTransportNorth._id, title: vehInnova.name, pricingBasis: 'per_group', quantity: 1, unitCost: 3600 },
          ],
        },
        {
          dayNumber: 5,
          title: 'Srinagar Airport Departure',
          destinationId: kashmir._id,
          summary: 'Breakfast and drop at Srinagar Airport with warm memories.',
          mealsIncluded: 'Breakfast',
          items: [
            { itemType: 'vehicle', masterRefId: vehInnova._id, vendorId: vTransportNorth._id, title: vehInnova.name, pricingBasis: 'per_group', quantity: 1, unitCost: 2000 },
          ],
        },
      ],
    },
    {
      code: 'PKG-MAN-3N4D',
      title: 'Manali Escape 3N/4D',
      destinationIds: [manali._id],
      nights: 3,
      daysCount: 4,
      packageCategory: 'Family',
      highlights: 'Hadimba Temple, Solang Valley, Atal Tunnel, Mall Road',
      days: [
        {
          dayNumber: 1,
          title: 'Arrival Manali & Local Sightseeing',
          destinationId: manali._id,
          summary: 'Check in to Snow Crest Resort, visit Hadimba Devi Temple & Mall Road.',
          mealsIncluded: 'Dinner',
          items: [
            { itemType: 'hotel', masterRefId: hManali._id, vendorId: vKashmirHotel._id, title: hManali.name, roomCategory: 'Super Deluxe', mealPlan: 'MAP', pricingBasis: 'per_group', quantity: 1, unitCost: 3500 },
            { itemType: 'vehicle', masterRefId: vehInnova._id, vendorId: vTransportNorth._id, title: vehInnova.name, pricingBasis: 'per_group', quantity: 1, unitCost: 3200 },
          ],
        },
        {
          dayNumber: 2,
          title: 'Solang Valley & Atal Tunnel',
          destinationId: manali._id,
          summary: 'Snow sports and scenic drive through Atal Tunnel.',
          mealsIncluded: 'Breakfast & Dinner',
          items: [
            { itemType: 'hotel', masterRefId: hManali._id, vendorId: vKashmirHotel._id, title: hManali.name, roomCategory: 'Super Deluxe', mealPlan: 'MAP', pricingBasis: 'per_group', quantity: 1, unitCost: 3500 },
            { itemType: 'activity', masterRefId: actSolang._id, vendorId: vGuide._id, title: actSolang.title, pricingBasis: 'per_group', quantity: 1, unitCost: 1500 },
          ],
        },
        {
          dayNumber: 3,
          title: 'Kullu & Naggar Castle',
          destinationId: manali._id,
          summary: 'River rafting point in Kullu and Naggar heritage tour.',
          mealsIncluded: 'Breakfast & Dinner',
          items: [
            { itemType: 'hotel', masterRefId: hManali._id, vendorId: vKashmirHotel._id, title: hManali.name, roomCategory: 'Super Deluxe', mealPlan: 'MAP', pricingBasis: 'per_group', quantity: 1, unitCost: 3500 },
          ],
        },
        {
          dayNumber: 4,
          title: 'Return Departure',
          destinationId: manali._id,
          summary: 'Morning breakfast and departure transfer.',
          mealsIncluded: 'Breakfast',
          items: [],
        },
      ],
    },
    {
      code: 'PKG-GOA-3N4D',
      title: 'Goa Beach Retreat 3N/4D',
      destinationIds: [goa._id],
      nights: 3,
      daysCount: 4,
      packageCategory: 'Standard',
      highlights: 'North Goa Beaches, South Goa Heritage, Sunset Cruise',
      days: [
        {
          dayNumber: 1,
          title: 'Goa Arrival & Beach Evening',
          destinationId: goa._id,
          summary: 'Airport pickup and relax at Calangute Beach.',
          mealsIncluded: 'Breakfast',
          items: [
            { itemType: 'hotel', masterRefId: hGoa._id, vendorId: vGoaResort._id, title: hGoa.name, roomCategory: 'Pool View', mealPlan: 'CP', pricingBasis: 'per_group', quantity: 1, unitCost: 4500 },
          ],
        },
        {
          dayNumber: 2,
          title: 'North Goa Fort & Beaches + Cruise',
          destinationId: goa._id,
          summary: 'Aguada Fort, Baga, Anjuna and Mandovi sunset cruise.',
          mealsIncluded: 'Breakfast',
          items: [
            { itemType: 'hotel', masterRefId: hGoa._id, vendorId: vGoaResort._id, title: hGoa.name, roomCategory: 'Pool View', mealPlan: 'CP', pricingBasis: 'per_group', quantity: 1, unitCost: 4500 },
            { itemType: 'activity', masterRefId: actGoaCruise._id, vendorId: vGoaResort._id, title: actGoaCruise.title, pricingBasis: 'per_person', quantity: 1, unitCost: 650 },
          ],
        },
        {
          dayNumber: 3,
          title: 'South Goa Churches & Miramar',
          destinationId: goa._id,
          summary: 'Basilica of Bom Jesus and Miramar Beach.',
          mealsIncluded: 'Breakfast',
          items: [
            { itemType: 'hotel', masterRefId: hGoa._id, vendorId: vGoaResort._id, title: hGoa.name, roomCategory: 'Pool View', mealPlan: 'CP', pricingBasis: 'per_group', quantity: 1, unitCost: 4500 },
          ],
        },
        {
          dayNumber: 4,
          title: 'Departure Drop',
          destinationId: goa._id,
          summary: 'Check-out and drop to Goa Airport / Madgaon Station.',
          mealsIncluded: 'Breakfast',
          items: [],
        },
      ],
    },
    {
      code: 'PKG-DEH-2N3D',
      title: 'Dehradun & Mussoorie Package 2N/3D',
      destinationIds: [dehradun._id],
      nights: 2,
      daysCount: 3,
      packageCategory: 'Family',
      highlights: 'Dehradun Pick-up, Sahastradhara, Robbers Cave, Mussoorie Mall Road & Kempty Falls',
      days: [
        {
          dayNumber: 1,
          title: 'Arrival Dehradun & Local Sightseeing',
          destinationId: dehradun._id,
          summary: 'Dehradun pickup, Robbers Cave, Tapkeshwar Temple & Forest Research Institute.',
          mealsIncluded: 'Dinner',
          items: [
            { itemType: 'vehicle', masterRefId: vehInnova._id, vendorId: vTransportNorth._id, title: vehInnova.name, pricingBasis: 'per_group', quantity: 1, unitCost: 3000 },
          ],
        },
        {
          dayNumber: 2,
          title: 'Mussoorie Excursion (Kempty Falls & Gun Hill)',
          destinationId: dehradun._id,
          summary: 'Full day Mussoorie sightseeing and evening return.',
          mealsIncluded: 'Breakfast & Dinner',
          items: [
            { itemType: 'vehicle', masterRefId: vehInnova._id, vendorId: vTransportNorth._id, title: vehInnova.name, pricingBasis: 'per_group', quantity: 1, unitCost: 3000 },
          ],
        },
        {
          dayNumber: 3,
          title: 'Sahastradhara & Dehradun Departure',
          destinationId: dehradun._id,
          summary: 'Morning visit to Sahastradhara and drop at Dehradun Station/Airport.',
          mealsIncluded: 'Breakfast',
          items: [],
        },
      ],
    },
    {
      code: 'PKG-KED-4N5D',
      title: 'Kedarnath Yatra Package 4N/5D',
      destinationIds: [kedarnath._id, dehradun._id],
      nights: 4,
      daysCount: 5,
      packageCategory: 'Pilgrimage',
      highlights: 'Dehradun/Haridwar Pick-up, Guptkashi, Sonprayag, Kedarnath Darshan',
      days: [
        {
          dayNumber: 1,
          title: 'Dehradun / Haridwar to Guptkashi',
          destinationId: kedarnath._id,
          summary: 'Drive via Devprayag & Rudraprayag to Guptkashi.',
          mealsIncluded: 'Breakfast & Dinner',
          items: [
            { itemType: 'vehicle', masterRefId: vehInnova._id, vendorId: vTransportNorth._id, title: vehInnova.name, pricingBasis: 'per_group', quantity: 1, unitCost: 3600 },
          ],
        },
        {
          dayNumber: 2,
          title: 'Sonprayag to Kedarnath Dham',
          destinationId: kedarnath._id,
          summary: 'Trek / Helicopter to Kedarnath Temple and evening Aarti.',
          mealsIncluded: 'Breakfast & Dinner',
          items: [],
        },
        {
          dayNumber: 3,
          title: 'Kedarnath to Guptkashi Return',
          destinationId: kedarnath._id,
          summary: 'Morning Darshan and return to Guptkashi.',
          mealsIncluded: 'Breakfast & Dinner',
          items: [],
        },
        {
          dayNumber: 4,
          title: 'Guptkashi to Rishikesh',
          destinationId: dehradun._id,
          summary: 'Drive to Rishikesh, Ganga Aarti at Triveni Ghat.',
          mealsIncluded: 'Breakfast & Dinner',
          items: [],
        },
        {
          dayNumber: 5,
          title: 'Drop at Dehradun / Haridwar',
          destinationId: dehradun._id,
          summary: 'Breakfast and departure drop.',
          mealsIncluded: 'Breakfast',
          items: [],
        },
      ],
    },
  ];

  for (const pkg of packages) {
    const pricing = calculateVersionPricing({
      days: pkg.days,
      paxAdults: 2,
      paxChildren: 0,
      pricingMode: 'per_person',
      markupType: 'percent',
      markupValue: settings.defaultMarkupPercent,
      gstPercent: settings.defaultGstPercent,
    });

    const itinerary = await TourItinerary.create({
      code: pkg.code,
      isTemplate: true,
      title: pkg.title,
      destinationIds: pkg.destinationIds,
      nights: pkg.nights,
      daysCount: pkg.daysCount,
      packageCategory: pkg.packageCategory,
      startingPricePerPerson: pricing.sellingPricePerPerson,
      highlights: pkg.highlights,
    });

    const version = await TourItineraryVersion.create({
      itineraryId: itinerary._id,
      versionNumber: 1,
      shareToken: crypto.randomBytes(8).toString('hex'),
      status: 'draft',
      pricingMode: 'per_person',
      paxAdults: 2,
      paxChildren: 0,
      ...pricing,
      inclusions: settings.defaultInclusions,
      exclusions: settings.defaultExclusions,
      terms: settings.defaultTerms,
      cancellationPolicy: settings.defaultCancellationPolicy,
      paymentSchedule: [
        { label: 'Booking Advance (30%)', percentage: 30, amount: Math.round(pricing.sellingPriceTotal * 0.3), dueDescription: 'On confirmation' },
        { label: 'Balance Before Travel (70%)', percentage: 70, amount: pricing.sellingPriceTotal - Math.round(pricing.sellingPriceTotal * 0.3), dueDescription: '7 days before departure' },
      ],
    });

    itinerary.activeVersionId = version._id;
    await itinerary.save();
  }

  // Sample Pre-filled WhatsApp Lead so Sales Inbox & CRM look live immediately
  await ingestInboundMessage({
    phone: '9820123456',
    name: 'Rahul Malhotra',
    rawText: 'Hi Sharma Tours, I want Kashmir Paradise 4N/5D [PKG-KASH-4N5D] for 4 adults in January.',
  });

  log('[TourSeed] Tour & Travels seed completed successfully.');
}

module.exports = { seedTourDatabase };
