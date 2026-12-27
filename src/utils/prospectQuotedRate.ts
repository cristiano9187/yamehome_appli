/**
 * Quoted nightly rate for a prospect fiche.
 * Deposit (caution) stays separate from the night rate and from totalStayPrice.
 */

import { getRateForApartment } from '../constants';

export interface ProspectQuotedRate {
  nights: number;
  nightlyRate: number | null;
  lodgingTotal: number | null;
  deposit: number | null;
  storedTotalIncludesDeposit: boolean;
  budget: number;
}

function parseYmd(ymd: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return NaN;
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return NaN;
  return dt.getTime();
}

export function countProspectNights(startDate: string, endDate: string): number {
  const a = parseYmd(startDate);
  const b = parseYmd(endDate);
  if (Number.isNaN(a) || Number.isNaN(b) || b <= a) return 0;
  return Math.ceil((b - a) / (1000 * 60 * 60 * 24));
}

function positiveNumber(value: unknown): number {
  if (value == null || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function resolveProspectQuotedRate(prospect: {
  apartmentName?: string;
  startDate?: string;
  endDate?: string;
  totalStayPrice?: number;
  budget?: number;
}): ProspectQuotedRate {
  const apartmentName = String(prospect.apartmentName || '').trim();
  const startDate = String(prospect.startDate || '').trim();
  const endDate = String(prospect.endDate || '').trim();
  const nights = countProspectNights(startDate, endDate);
  const stored = positiveNumber(prospect.totalStayPrice);
  const budgetRaw = prospect.budget != null ? Number(prospect.budget) : 0;
  const budget = Number.isFinite(budgetRaw) ? budgetRaw : 0;

  const rate =
    apartmentName && nights > 0
      ? getRateForApartment(apartmentName, nights)
      : { prix: 0, caution: 0, address: '' };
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

export function formatProspectQuotedRateLines(rate: ProspectQuotedRate): string[] {
  const lines: string[] = [];
  if (rate.nightlyRate != null) {
    lines.push(`Tarif nuit : ${rate.nightlyRate.toLocaleString('fr-FR')} FCFA`);
  }
  if (rate.lodgingTotal != null && rate.nights > 1) {
    lines.push(`Séjour (hors caution) : ${rate.lodgingTotal.toLocaleString('fr-FR')} FCFA`);
  } else if (rate.lodgingTotal != null && rate.nights === 1 && rate.nightlyRate !== rate.lodgingTotal) {
    lines.push(`Séjour (hors caution) : ${rate.lodgingTotal.toLocaleString('fr-FR')} FCFA`);
  }
  if (rate.deposit != null) {
    lines.push(`Caution : ${rate.deposit.toLocaleString('fr-FR')} FCFA`);
  }
  return lines;
}
