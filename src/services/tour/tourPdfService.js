const PDFDocument = require('pdfkit');

function buildPdfBuffer(renderFn) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 44 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    renderFn(doc);
    doc.end();
  });
}

function drawHeader(doc, agencyName, subtitle, badgeText) {
  doc.rect(44, 42, 507, 66).fill('#172C46');
  doc.fillColor('#C5A66A').fontSize(17).text(agencyName || 'Sharma Tours & Travels', 60, 56);
  doc.fillColor('#E2E8F0').fontSize(9.5).text(subtitle, 60, 80);
  if (badgeText) {
    doc.fillColor('#FDE68A').fontSize(10).text(badgeText, 410, 68, { width: 125, align: 'right' });
  }
  doc.y = 124;
}

/**
 * Customer-facing Quotation & Day-wise Itinerary PDF.
 * Never prints internal supplier costs or profit margins.
 */
async function generateQuotePDF(itinerary, version, setting) {
  return buildPdfBuffer((doc) => {
    drawHeader(
      doc,
      setting?.agencyName || 'Sharma Tours & Travels',
      `${itinerary.title} · ${itinerary.nights} Nights / ${itinerary.daysCount} Days`,
      `QUOTE V${version.versionNumber}`
    );

    doc.fillColor('#1E293B').fontSize(10);
    doc.text(`Package Code: ${itinerary.code}    Category: ${itinerary.packageCategory}`, 44, 124);
    doc.text(
      `Travelers: ${version.paxAdults} Adult(s)${version.paxChildren ? `, ${version.paxChildren} Child(ren)` : ''}    Status: ${version.status.toUpperCase()}`,
      44,
      140
    );
    if (version.validTill) {
      doc.text(`Valid Till: ${new Date(version.validTill).toLocaleDateString('en-IN')}`, 44, 156);
    }

    // Pricing box (Customer-facing totals only)
    doc.roundedRect(44, 176, 507, 56, 6).fillAndStroke('#F4F6F9', '#CBD5E1');
    doc.fillColor('#172C46').fontSize(10.5).text('Package Quotation Summary', 58, 186);
    doc.fillColor('#334155').fontSize(9.5).text(
      `Package Value: INR ${version.taxableAmount.toLocaleString('en-IN')}   |   GST (${version.gstPercent}%): INR ${version.gstAmount.toLocaleString('en-IN')}`,
      58,
      204
    );
    doc.fillColor('#172C46').fontSize(12).text(
      `Grand Total: INR ${version.sellingPriceTotal.toLocaleString('en-IN')} (${version.pricingMode === 'per_group' ? 'Group Total' : `INR ${version.sellingPricePerPerson.toLocaleString('en-IN')} / person`})`,
      58,
      218
    );

    let y = 250;
    doc.fillColor('#172C46').fontSize(12).text('Day-Wise Itinerary', 44, y);
    y += 18;

    for (const day of version.days || []) {
      if (y > 700) {
        doc.addPage();
        y = 50;
      }
      doc.fillColor('#172C46').fontSize(10.5).text(`Day ${day.dayNumber}: ${day.title}`, 44, y);
      y += 15;
      if (day.mealsIncluded) {
        doc.fillColor('#23845F').fontSize(8.5).text(`Meals: ${day.mealsIncluded}`, 54, y);
        y += 12;
      }
      if (day.summary) {
        doc.fillColor('#334155').fontSize(9).text(day.summary, 54, y, { width: 490 });
        y = doc.y + 4;
      }
      for (const item of day.items || []) {
        doc
          .fillColor('#475569')
          .fontSize(8.5)
          .text(
            `• [${item.itemType.toUpperCase()}] ${item.title}${item.roomCategory ? ` (${item.roomCategory} - ${item.mealPlan || 'MAP'})` : ''}`,
            62,
            y,
            { width: 480 }
          );
        y = doc.y + 2;
      }
      y += 8;
    }

    if (y > 650) {
      doc.addPage();
      y = 50;
    }
    if (version.inclusions?.length) {
      doc.fillColor('#172C46').fontSize(10.5).text('Inclusions', 44, y);
      y += 14;
      for (const inc of version.inclusions) {
        doc.fillColor('#334155').fontSize(8.5).text(`+ ${inc}`, 52, y, { width: 490 });
        y = doc.y + 2;
      }
      y += 8;
    }
    if (version.exclusions?.length) {
      doc.fillColor('#172C46').fontSize(10.5).text('Exclusions', 44, y);
      y += 14;
      for (const exc of version.exclusions) {
        doc.fillColor('#475569').fontSize(8.5).text(`- ${exc}`, 52, y, { width: 490 });
        y = doc.y + 2;
      }
      y += 8;
    }
    if (version.cancellationPolicy) {
      doc.fillColor('#172C46').fontSize(9.5).text('Cancellation Policy & Terms', 44, y);
      y += 13;
      doc.fillColor('#64748B').fontSize(8.5).text(version.cancellationPolicy, 44, y, { width: 500 });
    }
  });
}

/**
 * Operations Supplier / Hotel / Cab Confirmation Voucher PDF.
 */
async function generateVoucherPDF(voucher, booking, customer, vendor, setting) {
  return buildPdfBuffer((doc) => {
    drawHeader(
      doc,
      setting?.agencyName || 'Sharma Tours & Travels',
      `SERVICE VOUCHER — ${voucher.serviceType.toUpperCase()}`,
      voucher.voucherNumber
    );

    let y = 128;
    doc.fillColor('#1E293B').fontSize(10);
    doc.text(`Booking No: ${booking.bookingNumber}`, 44, y);
    doc.text(`Status: ${voucher.vendorStatus.toUpperCase()}`, 350, y);
    y += 18;
    doc.text(`Guest Name: ${customer?.name || 'Guest'} (${customer?.phone || '-'})`, 44, y);
    doc.text(`Pax: ${booking.paxAdults} Adults, ${booking.paxChildren} Children`, 350, y);
    y += 18;
    doc.text(`Supplier: ${vendor?.name || 'Partner Vendor'} (${vendor?.phone || '-'})`, 44, y);
    if (voucher.confirmationRef) doc.text(`Supplier Ref: ${voucher.confirmationRef}`, 350, y);

    y += 28;
    doc.moveTo(44, y).lineTo(551, y).strokeColor('#CBD5E1').stroke();
    y += 14;

    doc.fillColor('#172C46').fontSize(11).text('Service Details', 44, y);
    y += 18;
    doc.fillColor('#334155').fontSize(10).text(`Service: ${voucher.serviceTitle}`, 44, y);
    y += 16;
    if (voucher.serviceDateFrom) {
      doc.text(
        `Dates: ${new Date(voucher.serviceDateFrom).toLocaleDateString('en-IN')} to ${
          voucher.serviceDateTo ? new Date(voucher.serviceDateTo).toLocaleDateString('en-IN') : '-'
        }`,
        44,
        y
      );
      y += 16;
    }
    if (voucher.hotelName) {
      doc.text(
        `Hotel: ${voucher.hotelName} | Room: ${voucher.roomCategory || '-'} | Meal Plan: ${voucher.mealPlan || '-'} | Rooms: ${voucher.roomsCount}`,
        44,
        y
      );
      y += 16;
    }
    if (voucher.driverName || voucher.vehicleNumber) {
      doc.text(
        `Driver: ${voucher.driverName || '-'} (${voucher.driverPhone || '-'}) | Vehicle: ${voucher.vehicleNumber || '-'}`,
        44,
        y
      );
      y += 16;
    }
    if (voucher.pickupPoint) {
      doc.text(`Pickup / Reporting Point: ${voucher.pickupPoint}`, 44, y);
      y += 16;
    }
    if (voucher.specialInstructions) {
      doc.text(`Instructions: ${voucher.specialInstructions}`, 44, y, { width: 500 });
    }
  });
}

/**
 * GST Tax Invoice PDF for TourBooking.
 */
async function generateInvoicePDF(invoice, booking, setting) {
  return buildPdfBuffer((doc) => {
    drawHeader(
      doc,
      setting?.agencyName || 'Sharma Tours & Travels',
      `TAX INVOICE (SAC ${invoice.sacCode}) · Agency GSTIN: ${setting?.gstin || 'Unregistered / Applied'}`,
      invoice.invoiceNumber
    );

    let y = 128;
    doc.fillColor('#1E293B').fontSize(10);
    doc.text(`Billed To: ${invoice.customerName}`, 44, y);
    doc.text(`Invoice Date: ${new Date(invoice.issuedAt).toLocaleDateString('en-IN')}`, 360, y);
    y += 16;
    doc.text(`Mobile: ${invoice.customerPhone || '-'}`, 44, y);
    doc.text(`Booking No: ${booking?.bookingNumber || '-'}`, 360, y);
    y += 16;
    if (invoice.customerGstin) {
      doc.text(`Customer GSTIN: ${invoice.customerGstin}`, 44, y);
      y += 16;
    }
    doc.text(`Place of Supply: ${invoice.placeOfSupplyState || setting?.state || 'Delhi'}`, 44, y);
    y += 26;

    doc.moveTo(44, y).lineTo(551, y).strokeColor('#172C46').stroke();
    y += 14;

    const lines = [
      [`Tour Package: ${booking?.title || 'Domestic Holiday Package'} (SAC ${invoice.sacCode})`, `INR ${invoice.taxableAmount.toLocaleString('en-IN')}`],
      ...(invoice.igst > 0
        ? [[`IGST (${invoice.gstPercent}%)`, `INR ${invoice.igst.toLocaleString('en-IN')}`]]
        : [
            [`CGST (${invoice.gstPercent / 2}%)`, `INR ${invoice.cgst.toLocaleString('en-IN')}`],
            [`SGST (${invoice.gstPercent / 2}%)`, `INR ${invoice.sgst.toLocaleString('en-IN')}`],
          ]),
    ];

    for (const [label, amt] of lines) {
      doc.fillColor('#334155').fontSize(10).text(label, 44, y, { width: 360 });
      doc.text(amt, 400, y, { width: 150, align: 'right' });
      y += 22;
    }

    doc.moveTo(44, y + 4).lineTo(551, y + 4).strokeColor('#172C46').lineWidth(1.5).stroke();
    doc.fillColor('#172C46').fontSize(12.5).text('Invoice Grand Total', 44, y + 14);
    doc.text(`INR ${invoice.totalAmount.toLocaleString('en-IN')}`, 360, y + 14, { width: 190, align: 'right' });
  });
}

module.exports = {
  generateQuotePDF,
  generateVoucherPDF,
  generateInvoicePDF,
};
