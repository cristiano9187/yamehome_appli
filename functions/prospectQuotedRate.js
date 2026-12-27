'use strict';

/**
 * Quoted nightly rate for a prospect fiche.
 * Deposit (caution) stays separate from the night rate and from totalStayPrice.
 */

const { getRateForApartment, countNights } = require('./pricing');

function positiveNumber(value) {
  if (value == null || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * @param {Record<string, unknown>} prospect
 * @returns {{
 *   nights: number,
 *   nightlyRate: number | null,
 *   lodgingTotal: number | null,
 *   deposit: number | null,
 *   storedTotalIncludesDeposit: boolean,
 *   budget: number,
 * }}
 */
function resolveProspectQuotedRate(prospect) {
  const row = prospect && typeof prospect === 'object' ? prospect : {};
  const apartmentName = String(row.apartmentName || '').trim();
  const startDate = String(row.startDate || '').trim();
  const endDate = String(row.endDate || '').trim();
  const nights = countNights(startDate, endDate);
  const stored = positiveNumber(row.totalStayPrice);
  const budgetRaw = row.budget != null && row.budget !== '' ? Number(row.budget) : 0;
  const budget = Number.isFinite(budgetRaw) ? budgetRaw : 0;

  const rate =
    apartmentName && nights > 0
      ? getRateForApartment(apartmentName, nights)
      : { prix: 0, caution: 0 };
  const catalogNightly = rate.prix > 0 ? rate.prix : 0;
  const catalogLodging = catalogNightly > 0 && nights > 0 ? catalogNightly * nights : 0;
  const catalogDeposit = rate.caution > 0 ? rate.caution : 0;
  const catalogWithDeposit = catalogLodging + catalogDeposit;

  let lodgingTotal = stored;
  let storedTotalIncludesDeposit = false;

  if (stored > 0 && catalogDeposit > 0 && catalogLodging > 0 && stored === catalogWithDeposit) {
    lodgingTotal = catalogLodging;
    storedTotalIncludesDeposit = true;
  }

  let nightlyRate = 0;
  if (storedTotalIncludesDeposit && catalogNightly > 0) {
    nightlyRate = catalogNightly;
  } else if (nights > 0 && lodgingTotal > 0) {
    nightlyRate = Math.round(lodgingTotal / nights);
  } else if (catalogNightly > 0) {
    nightlyRate = catalogNightly;
    lodgingTotal = catalogLodging;
  }

  return {
    nights,
    nightlyRate: nightlyRate > 0 ? nightlyRate : null,
    lodgingTotal: lodgingTotal > 0 ? lodgingTotal : null,
    deposit: catalogDeposit > 0 ? catalogDeposit : null,
    storedTotalIncludesDeposit,
    budget,
  };
}

/** Stay price stored on new saves: nights × nightly rate, deposit excluded. */
function lodgingStayPrice(apartmentName, nights) {
  const n = Number(nights) || 0;
  if (n <= 0) return 0;
  const rate = getRateForApartment(String(apartmentName || ''), n);
  return rate.prix > 0 ? n * rate.prix : 0;
}

module.exports = {
  resolveProspectQuotedRate,
  lodgingStayPrice,
};
