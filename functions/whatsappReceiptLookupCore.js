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
  const it = d.match(/(39\d{8,11})/);
  if (it) return it[1];
  const last9 = d.slice(-9);
  if (last9.length === 9) return `237${last9}`;
  return d.slice(0, 15);
}

/**
 * Variantes téléphone pour match Firestore `phone` (souvent stocké avec ou sans + / indicatif).
 * @param {string} waDigits
 * @returns {string[]}
 */
function expandPhoneForms(waDigits) {
  const d = digitsOnly(waDigits);
  const set = new Set();
  if (!d) return [];

  set.add(d);

  // Cameroun : 2376XXXXXXXX ↔ 237XXXXXXXX (6 national omis par WA)
  if (d.startsWith('2376') && d.length === 12) {
    set.add(`237${d.slice(4)}`);
  }
  if (d.startsWith('237') && d.length === 11 && d[3] !== '6') {
    set.add(`2376${d.slice(3)}`);
  }
  if (d.startsWith('237') && d.length > 3) {
    set.add(d.slice(3));
  }
  // National CM 9 chiffres commençant par 6
  if (d.length === 9 && d.startsWith('6')) {
    set.add(`237${d}`);
    set.add(`237${d.slice(1)}`);
  }
  if (d.length === 8) {
    set.add(`2376${d}`);
    set.add(`237${d}`);
  }

  // Italie : 39 + national (souvent 3xxxxxxxx)
  if (d.startsWith('39') && d.length >= 11 && d.length <= 13) {
    const national = d.slice(2);
    set.add(national);
    if (national.startsWith('0')) set.add(national.slice(1));
  }
  // Si on reçoit le national IT (10 chiffres commençant par 3)
  if (d.length === 10 && d.startsWith('3') && !d.startsWith('237')) {
    set.add(`39${d}`);
  }

  // France 33
  if (d.startsWith('33') && d.length >= 11) {
    set.add(d.slice(2));
    if (d[2] === '0') set.add(d.slice(3));
  }

  if (d.startsWith('0') && d.length > 1) set.add(d.slice(1));

  // Derniers 9 / 8 (tolérance)
  if (d.length > 9) set.add(d.slice(-9));
  if (d.length > 8) set.add(d.slice(-8));

  return [...set].filter(Boolean);
}

/**
 * Formats « humains » souvent saisis dans l'Appli (espaces, +237 …).
 * Firestore `phone` est parfois stocké tel quel — pas seulement des chiffres.
 * @param {string} waDigits
 * @returns {string[]}
 */
function expandPhoneDisplayForms(waDigits) {
  const d = digitsOnly(waDigits);
  const out = new Set();
  const add = (s) => {
    const t = String(s || '').trim();
    if (t) out.add(t);
  };

  let national = '';
  if (d.startsWith('237') && d.length === 12) national = d.slice(3);
  else if (d.length === 9 && d.startsWith('6')) national = d;

  if (national.length === 9) {
    const triple = `${national.slice(0, 3)} ${national.slice(3, 5)} ${national.slice(5, 7)} ${national.slice(7, 9)}`;
    const singleSix = `${national[0]} ${national.slice(1, 3)} ${national.slice(3, 5)} ${national.slice(5, 7)} ${national.slice(7, 9)}`;
    add(triple);
    add(singleSix);
    for (const core of [triple, singleSix]) {
      add(`+237 ${core}`);
      add(`237 ${core}`);
      add(`+237${core.replace(/\s/g, '')}`);
    }
  }

  // Italie : +39 327 022 3168 style (3 + 3 + 4 groupings when long enough)
  if (d.startsWith('39') && d.length >= 11) {
    const n = d.slice(2);
    if (n.length === 10) {
      add(`+39 ${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`);
      add(`39 ${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`);
    }
  }

  return [...out];
}

/** @deprecated alias — garder compat exports */
function expandCameroonPhoneForms(waDigits) {
  return expandPhoneForms(waDigits).slice(0, MAX_IN_QUERY);
}

/**
 * Valeurs exactes pour Firestore `in` (chiffres + préfixe + formats display), chunkées par 10.
 * @param {string} waDigits
 * @returns {string[][]}
 */
function phoneQueryValues(waDigits) {
  const digitForms = expandPhoneForms(waDigits);
  const displayForms = expandPhoneDisplayForms(waDigits);
  const values = [];
  const seen = new Set();
  const add = (v) => {
    const k = String(v || '').trim();
    if (!k || seen.has(k)) return;
    seen.add(k);
    values.push(k);
  };
  for (const f of digitForms) {
    add(f);
    add(`+${f}`);
  }
  for (const f of displayForms) add(f);
  return values;
}

function phoneQueryChunks(waDigits) {
  const uniq = phoneQueryValues(waDigits);
  const chunks = [];
  for (let i = 0; i < uniq.length; i += MAX_IN_QUERY) {
    chunks.push(uniq.slice(i, i + MAX_IN_QUERY));
  }
  return chunks;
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
  const money = (v) =>
    v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v);
  return {
    logement: logement || 'Logement YameHome',
    chatId: digitsOnly(phoneDigits || primary?.phone || ''),
    receiptId: primary?.receiptId || '',
    firestoreId: primary?.id || '',
    startDate: primary?.startDate || '',
    endDate: primary?.endDate || '',
    stayKind: primary?.stayKind || '',
    firstName: primary?.firstName || '',
    lastName: primary?.lastName || '',
    grandTotal: money(primary?.grandTotal),
    totalPaid: money(primary?.totalPaid),
    remaining: money(primary?.remaining),
    hasActiveStay: Boolean(lookupBody?.hasActiveStay),
    hasUpcoming: Boolean(lookupBody?.hasUpcoming),
    hasPast: Boolean(lookupBody?.hasPast),
    matchCount: Number(lookupBody?.matchCount || 0),
  };
}

function shouldRouteSejour(conversationStatus, flags) {
  if (String(conversationStatus || '').toUpperCase() === 'HUMAN') return false;
  if (String(conversationStatus || '').toUpperCase() === 'SEJOUR') return true;
  return Boolean(flags?.hasActiveStay || flags?.hasUpcoming);
}

/**
 * Résumé compact pour l'agent (pas d'historique JSON complet — économie tokens).
 * @param {object} lookupBody résultat aggregate + receipts[]
 * @param {object|null} clientDirectory fiche `clients` Firestore si trouvée
 */
function buildClientSummary(lookupBody, clientDirectory = null) {
  const rows = Array.isArray(lookupBody?.receipts) ? lookupBody.receipts : [];
  const past = rows.filter((r) => r.stayKind === 'past');
  const upcoming = rows.filter((r) => r.stayKind === 'upcoming');
  const active = rows.filter((r) => r.stayKind === 'active');
  const matchCount = Number(lookupBody?.matchCount || rows.length || 0);

  const lastPast = [...past].sort((a, b) =>
    String(b.endDate || '').localeCompare(String(a.endDate || '')),
  )[0];

  let lastPastStayLabel = '';
  if (lastPast) {
    const apt = String(lastPast.apartmentName || 'séjour').trim();
    const sd = String(lastPast.startDate || '').slice(0, 10);
    const ed = String(lastPast.endDate || '').slice(0, 10);
    lastPastStayLabel = `${apt}${sd && ed ? ` (${sd} → ${ed})` : ''}`.slice(0, 140);
  }

  const prefs = clientDirectory?.preferences
    ? String(clientDirectory.preferences).trim().slice(0, 200)
    : '';

  return {
    isKnownClient: matchCount > 0,
    isReturningGuest: past.length > 0,
    pastStayCount: past.length,
    upcomingStayCount: upcoming.length,
    activeStayCount: active.length,
    totalReceipts: matchCount,
    lastPastStayLabel,
    preferencesPreview: prefs,
    directoryMatch: Boolean(clientDirectory?.id),
    directoryFirstName: String(clientDirectory?.firstName || ''),
    directoryLastName: String(clientDirectory?.lastName || ''),
  };
}

module.exports = {
  MAX_IN_QUERY,
  MAX_RESULTS,
  digitsOnly,
  normalizeWaPhoneQuery,
  phoneCandidates: expandPhoneForms,
  expandCameroonPhoneForms,
  expandPhoneForms,
  expandPhoneDisplayForms,
  phoneQueryValues,
  phoneQueryChunks,
  classifyStay,
  todayDouala,
  sanitizeReceiptRow,
  aggregateReceiptDocs,
  toStayInfo,
  shouldRouteSejour,
  buildClientSummary,
};
