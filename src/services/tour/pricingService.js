/**
 * Itinerary & Quotation Pricing Engine for Sharma Tours & Travels.
 * Keeps internal supplier costs and margins strictly isolated from customer views.
 */

/**
 * Find the applicable seasonal rate for a hotel room category & meal plan on a target date.
 */
function lookupHotelSeasonRate(hotel, roomCategory, mealPlan, travelDate) {
  if (!hotel || !Array.isArray(hotel.seasonRates) || hotel.seasonRates.length === 0) {
    return null;
  }
  const target = travelDate ? new Date(travelDate) : new Date();
  const candidates = hotel.seasonRates.filter((r) => {
    const catMatch = !roomCategory || r.roomCategory.toLowerCase() === roomCategory.toLowerCase();
    const mealMatch = !mealPlan || r.mealPlan === mealPlan;
    return catMatch && mealMatch;
  });

  const seasonalMatch = candidates.find(
    (r) => new Date(r.validFrom) <= target && target <= new Date(r.validTo)
  );
  return seasonalMatch || candidates[0] || hotel.seasonRates[0];
}

/**
 * Recalculate cost breakdown, markup, GST, and per-person / total selling price.
 * Mutates and returns plain pricing summary fields ready to save on TourItineraryVersion.
 */
function calculateVersionPricing({
  days = [],
  paxAdults = 2,
  paxChildren = 0,
  pricingMode = 'per_person',
  markupType = 'percent',
  markupValue = 15,
  discountAmount = 0,
  gstPercent = 5,
}) {
  let hotelCost = 0;
  let transportCost = 0;
  let activityCost = 0;
  let miscCost = 0;

  const totalPaxForActivities = Math.max(1, Number(paxAdults || 2) + Number(paxChildren || 0) * 0.5);

  const normalizedDays = days.map((day) => {
    const items = (day.items || []).map((item, idx) => {
      const qty = Math.max(1, Number(item.quantity || 1));
      const unitCost = Math.max(0, Number(item.unitCost || 0));
      const multiplier = item.pricingBasis === 'per_person' ? totalPaxForActivities * qty : qty;
      const itemTotalCost = Math.round(unitCost * multiplier);

      if (item.itemType === 'hotel') hotelCost += itemTotalCost;
      else if (item.itemType === 'vehicle') transportCost += itemTotalCost;
      else if (item.itemType === 'activity') activityCost += itemTotalCost;
      else miscCost += itemTotalCost;

      return {
        ...item,
        sortOrder: item.sortOrder ?? idx,
        quantity: qty,
        unitCost,
        totalInternalCost: itemTotalCost,
      };
    });
    return { ...day, items };
  });

  const totalInternalCost = hotelCost + transportCost + activityCost + miscCost;
  const rawMarkup =
    markupType === 'flat'
      ? Number(markupValue || 0)
      : Math.round(totalInternalCost * (Number(markupValue || 0) / 100));
  const markupAmount = Math.max(0, rawMarkup);

  const safeDiscount = Math.max(0, Number(discountAmount || 0));
  const taxableAmount = Math.max(0, totalInternalCost + markupAmount - safeDiscount);
  const safeGstPercent = Math.max(0, Number(gstPercent ?? 5));
  const gstAmount = Math.round(taxableAmount * (safeGstPercent / 100));
  const sellingPriceTotal = taxableAmount + gstAmount;

  const adults = Math.max(1, Number(paxAdults || 2));
  const sellingPricePerPerson =
    pricingMode === 'per_group' ? sellingPriceTotal : Math.ceil(sellingPriceTotal / adults);

  return {
    days: normalizedDays,
    hotelCost,
    transportCost,
    activityCost,
    miscCost,
    totalInternalCost,
    markupAmount,
    discountAmount: safeDiscount,
    taxableAmount,
    gstPercent: safeGstPercent,
    gstAmount,
    sellingPriceTotal,
    sellingPricePerPerson,
  };
}

/**
 * Strip all internal costs & profit margins before sending a quotation to a public customer link.
 */
function toCustomerQuoteView(itinerary, version, setting) {
  const safeDays = (version.days || []).map((day) => ({
    dayNumber: day.dayNumber,
    title: day.title,
    destinationId: day.destinationId,
    summary: day.summary,
    mealsIncluded: day.mealsIncluded,
    items: (day.items || []).map((item) => ({
      itemType: item.itemType,
      title: item.title,
      description: item.description,
      roomCategory: item.roomCategory,
      mealPlan: item.mealPlan,
      quantity: item.quantity,
      notes: item.notes,
    })),
  }));

  return {
    agency: {
      name: setting?.agencyName || 'Sharma Tours & Travels',
      phone: setting?.phone || '',
      email: setting?.email || '',
      address: setting?.address || '',
    },
    itinerary: {
      code: itinerary.code,
      title: itinerary.title,
      nights: itinerary.nights,
      daysCount: itinerary.daysCount,
      packageCategory: itinerary.packageCategory,
      highlights: itinerary.highlights,
    },
    quote: {
      _id: version._id,
      versionNumber: version.versionNumber,
      shareToken: version.shareToken,
      status: version.status,
      validTill: version.validTill,
      travelStartDate: version.travelStartDate,
      pricingMode: version.pricingMode,
      paxAdults: version.paxAdults,
      paxChildren: version.paxChildren,
      taxableAmount: version.taxableAmount,
      gstPercent: version.gstPercent,
      gstAmount: version.gstAmount,
      sellingPriceTotal: version.sellingPriceTotal,
      sellingPricePerPerson: version.sellingPricePerPerson,
      inclusions: version.inclusions,
      exclusions: version.exclusions,
      terms: version.terms,
      cancellationPolicy: version.cancellationPolicy,
      paymentSchedule: version.paymentSchedule,
      days: safeDays,
      sentAt: version.sentAt,
      viewedAt: version.viewedAt,
      respondedAt: version.respondedAt,
    },
  };
}

module.exports = {
  lookupHotelSeasonRate,
  calculateVersionPricing,
  toCustomerQuoteView,
};
