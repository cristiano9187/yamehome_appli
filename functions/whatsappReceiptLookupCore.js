'use strict';

/**
 * Logique pure lookup reçus (testable sans Firebase).
 */

const MAX_IN_QUERY = 10;
const MAX_RESULTS = 20;

function digitsOnly(s) {
  return String(s || '').replace(/\D/g, '');
}

function normalizeWaPhoneQuery(s) {
  let d = digitsOnly(s);
  if (d.length <= 15) return d;
  const cm = d.match(/(237\d{9})/);
  if (cm) return cm[1];
  const last9 = d.slice(-9);
  if (last9.length === 9) return `237${last9}`;
  return d.slice(0, 15);
}

function phoneCandidates(waDigits) {
  const d = digitsOnly(waDigits);
  const set = new Set();
  if (d) set.add(d);
  if (d.length > 9) set.add(d.slice(-9));
  if (d.length > 8) set.add(d.slice(-8));
  if (d.startsWith('237') && d.length > 3) set.add(d.slice(3));
  if (!d.startsWith('237') && d.length >= 8 && d.length <= 12) set.add(`237${d}`);
  if (d.startsWith('0') && d.length > 1) set.add(d.slice(1));
  return [...set].filter(Boolean).slice(0, MAX_IN_QUERY);
}

/**
 * Variantes CM : WA peut omettre le 6 national (2376XXXXXXXX ↔ 237XXXXXXXX).
 * @param {string} waDigits
 * @returns {string[]}
 */
function expandCameroonPhoneForms(waDigits) {
  const d = digitsOnly(waDigits);
  const set = new Set();
  if (!d) return [];
  set.add(d);
  if (d.startsWith('2376') && d.length === 12) {
    set.add(`237${d.slice(4)}`);
  }
  if (d.startsWith('237') && d.length === 11 && d[3] !== '6') {
    set.add(`2376${d.slice(3)}`);
  }
  for (const base of [...set]) {
    for (const c of phoneCandidates(base)) set.add(c);
  }
  return [...set].filter(Boolean).slice(0, MAX_IN_QUERY);
}

/**
 * @param {string} today YYYY-MM-DD
 * @param {{ startDate?: string, endDate?: string, status?: string }} row
 */
function classifyStay(today, row) {
  const status = String(row.status || '').toUpperCase();
  if (status && status !== 'VALIDE') {
    return { kind: 'cancelled', hasActiveStay: false, hasUpcoming: false, hasPast: false };
  }
  const start = String(row.startDate || '').slice(0, 10);
  const end = String(row.endDate || '').slice(0, 10);
  if (!start || !end) {
    return { kind: 'unknown', hasActiveStay: false, hasUpcoming: false, hasPast: false };
  }
  if (start <= today && today <= end) {
    return { kind: 'active', hasActiveStay: true, hasUpcoming: false, hasPast: false };
  }
  if (start > today) {
    return { kind: 'upcoming', hasActiveStay: false, hasUpcoming: true, hasPast: false };
  }
  return { kind: 'past', hasActiveStay: false, hasUpcoming: false, hasPast: false };
}

function todayDouala(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Douala',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function sanitizeReceiptRow(row, today) {
  const n = (x) => (x === undefined || x === null ? '' : x);
  const flags = classifyStay(today, row);
  const segments = Array.isArray(row.staySegments)
    ? row.staySegments.map((s) => ({
        id: n(s.id),
        calendarSlug: n(s.calendarSlug),
        apartmentName: n(s.apartmentName),
        startDate: n(s.startDate),
        endDate: n(s.endDate),
      }))
    : [];

  return {
    id: n(row.id),
    receiptId: n(row.receiptId),
    firstName: n(row.firstName),
    lastName: n(row.lastName),
    phone: n(row.phone),
    apartmentName: n(row.apartmentName),
    calendarSlug: n(row.calendarSlug),
    startDate: n(row.startDate),
    endDate: n(row.endDate),
    status: n(row.status) || 'VALIDE',
    grandTotal: row.grandTotal != null ? Number(row.grandTotal) : null,
    totalPaid: row.totalPaid != null ? Number(row.totalPaid) : null,
    remaining: row.remaining != null ? Number(row.remaining) : null,
    staySegments: segments,
    sourceCollection: row._source || 'receipts',
    stayKind: flags.kind,
  };
}

/**
 * Agrège une liste de docs reçus (déjà chargés) → flags + primary.
 * @param {object[]} docs
 * @param {string} today
 */
function aggregateReceiptDocs(docs, today) {
  let rows = (docs || []).map((r) => sanitizeReceiptRow(r, today));

  rows.sort((a, b) => {
    const rank = { active: 0, upcoming: 1, past: 2, cancelled: 3, unknown: 4 };
    const ra = rank[a.stayKind] ?? 9;
    const rb = rank[b.stayKind] ?? 9;
    if (ra !== rb) return ra - rb;
    return String(b.startDate || '').localeCompare(String(a.startDate || ''));
  });

  rows = rows.slice(0, MAX_RESULTS);

  const hasActiveStay = rows.some((r) => r.stayKind === 'active');
  const hasUpcoming = rows.some((r) => r.stayKind === 'upcoming');
  const hasPast = rows.some((r) => r.stayKind === 'past');

  const primary =
    rows.find((r) => r.stayKind === 'active') ||
    rows.find((r) => r.stayKind === 'upcoming') ||
    rows[0] ||
    null;

  return {
    hasActiveStay,
    hasUpcoming,
    hasPast,
    matchCount: rows.length,
    primary,
    receipts: rows,
  };
}

function toStayInfo(lookupBody, phoneDigits) {
  const primary = lookupBody?.primary || null;
  const logement = primary ? String(primary.apartmentName || '').trim() : '';
  return {
    logement: logement || 'Logement YameHome',
    chatId: digitsOnly(phoneDigits || primary?.phone || ''),
    receiptId: primary?.receiptId || '',
    firestoreId: primary?.id || '',
    startDate: primary?.startDate || '',
    endDate: primary?.endDate || '',
    stayKind: primary?.stayKind || '',
    hasActiveStay: Boolean(lookupBody?.hasActiveStay),
    hasUpcoming: Boolean(lookupBody?.hasUpcoming),
    hasPast: Boolean(lookupBody?.hasPast),
    matchCount: Number(lookupBody?.matchCount || 0),
  };
}

/**
 * Décide si le graphe doit router en SEJOUR.
 * @param {string} conversationStatus
 * @param {{ hasActiveStay?: boolean }} flags
 */
function shouldRouteSejour(conversationStatus, flags) {
  if (String(conversationStatus || '').toUpperCase() === 'HUMAN') return false;
  if (String(conversationStatus || '').toUpperCase() === 'SEJOUR') return true;
  return Boolean(flags?.hasActiveStay);
}

module.exports = {
  MAX_IN_QUERY,
  MAX_RESULTS,
  digitsOnly,
  normalizeWaPhoneQuery,
  phoneCandidates,
  expandCameroonPhoneForms,
  classifyStay,
  todayDouala,
  sanitizeReceiptRow,
  aggregateReceiptDocs,
  toStayInfo,
  shouldRouteSejour,
};
