'use strict';

/**
 * Create a WHATSAPP prospect for the n8n bot.
 * Auth: X-Yamehome-Key (= WHATSAPP_PROSPECT_LOOKUP_KEY), same as the other whatsapp* HTTP functions.
 *
 * Writes only `prospects`. Does not create a receipt, does not write `public_calendar`
 * or `blocked_dates`, and does not send WhatsApp, email, or a receipt copy.
 * Team alerts stay on the existing `onProspectCreatedSendEmail` trigger.
 */

const crypto = require('crypto');
const { logger } = require('firebase-functions');
const {
  TARIFS,
  ALLOWED_CALENDAR_SLUGS,
  countNights,
  tomorrowYmdDouala,
} = require('./pricing');
const { lodgingStayPrice } = require('./prospectQuotedRate');

const WHATSAPP_BOT_AUTHOR_UID = 'yamehome-whatsapp-bot';
const OPEN_PROSPECT_STATUSES = ['NOUVEAU', 'A_RELANCER', 'EN_NEGOCIATION'];

const REFUSAL = {
  UNAUTHORIZED: 'UNAUTHORIZED',
  METHOD_NOT_ALLOWED: 'METHOD_NOT_ALLOWED',
  MISSING_FIELDS: 'MISSING_FIELDS',
  AMBIGUOUS_UNIT: 'AMBIGUOUS_UNIT',
  INVALID_DATES: 'INVALID_DATES',
  NOT_LIBRE: 'NOT_LIBRE',
  DUPLICATE_OPEN_PROSPECT: 'DUPLICATE_OPEN_PROSPECT',
  CALENDAR_UNAVAILABLE: 'CALENDAR_UNAVAILABLE',
  LOOKUP_UNAVAILABLE: 'LOOKUP_UNAVAILABLE',
};

function clampStr(s, max) {
  if (typeof s !== 'string') return '';
  const t = s.trim();
  return t.length > max ? t.slice(0, max) : t;
}

function digitsOnly(s) {
  return String(s || '').replace(/\D/g, '');
}

/** Last 9 digits — same tolerance as staff `normalizePhoneDigits`. */
function phoneMatchKey(raw) {
  const digits = digitsOnly(raw);
  if (digits.length < 8) return '';
  return digits.slice(-9);
}

function normalizeLabel(s) {
  return String(s || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function todayYmdDouala() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Douala',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

function verifyKey(req, expectedKey) {
  const expected = String(expectedKey || '').trim();
  const headerKey = req.get('x-yamehome-key') || req.get('X-Yamehome-Key') || '';
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const qKey =
    (typeof req.query?.key === 'string' && req.query.key) ||
    (typeof body.key === 'string' ? body.key : '') ||
    headerKey;
  if (!expected || !qKey || expected.length !== String(qKey).trim().length) {
    return false;
  }
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(qKey).trim(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function refuse(status, code, error, extra) {
  return {
    status,
    body: { ok: false, code, error, ...(extra || {}) },
  };
}

function splitFullName(fullName) {
  const parts = String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return { firstName: '', lastName: '' };
  if (parts.length === 1) return { firstName: '', lastName: parts[0] };
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] };
}

function apartmentNamesForSlug(slug) {
  return Object.keys(TARIFS).filter((name) => (TARIFS[name].units || []).includes(slug));
}

function findTarifByApartment(apartment) {
  if (TARIFS[apartment]) return apartment;
  const want = normalizeLabel(apartment);
  if (!want) return '';
  const exact = Object.keys(TARIFS).find((name) => normalizeLabel(name) === want);
  return exact || '';
}

/** Units that an apartment label could refer to. More than one means the bot must send calendarSlug. */
function candidateUnitsForApartment(apartment) {
  const tarifName = findTarifByApartment(apartment);
  if (tarifName) return [...(TARIFS[tarifName].units || [])];

  const want = normalizeLabel(apartment);
  if (!want) return [];
  const units = new Set();
  for (const [name, tarif] of Object.entries(TARIFS)) {
    const n = normalizeLabel(name);
    if (n === want || n.includes(want) || want.includes(n)) {
      for (const slug of tarif.units || []) units.add(slug);
    }
  }
  return [...units];
}

/**
 * Resolve a unique calendar unit. Multi-unit apartments without a matching slug
 * are ambiguous and are never guessed.
 */
function resolveUnit(apartmentRaw, calendarSlugRaw) {
  const apartment = clampStr(apartmentRaw, 160);
  const calendarSlug = clampStr(calendarSlugRaw, 80).toLowerCase();

  if (!apartment) {
    return { ok: false, code: REFUSAL.MISSING_FIELDS, error: 'apartment is required' };
  }

  const tarifName = findTarifByApartment(apartment);
  if (tarifName) {
    const units = TARIFS[tarifName].units || [];
    if (units.length > 1) {
      if (!calendarSlug) {
        return {
          ok: false,
          code: REFUSAL.AMBIGUOUS_UNIT,
          error: 'apartment has several units; calendarSlug is required',
          units,
        };
      }
      if (!units.includes(calendarSlug)) {
        return {
          ok: false,
          code: REFUSAL.AMBIGUOUS_UNIT,
          error: 'calendarSlug does not belong to apartment',
          units,
        };
      }
      return { ok: true, apartmentName: tarifName, calendarSlug };
    }
    const only = units[0] || '';
    if (!calendarSlug) {
      return { ok: false, code: REFUSAL.MISSING_FIELDS, error: 'calendarSlug is required' };
    }
    if (calendarSlug !== only) {
      return {
        ok: false,
        code: REFUSAL.AMBIGUOUS_UNIT,
        error: 'calendarSlug does not belong to apartment',
        units,
      };
    }
    return { ok: true, apartmentName: tarifName, calendarSlug };
  }

  if (!calendarSlug) {
    return { ok: false, code: REFUSAL.MISSING_FIELDS, error: 'calendarSlug is required' };
  }
  if (!ALLOWED_CALENDAR_SLUGS.has(calendarSlug)) {
    return {
      ok: false,
      code: REFUSAL.AMBIGUOUS_UNIT,
      error: 'calendarSlug is not a known unit',
    };
  }

  const names = apartmentNamesForSlug(calendarSlug);
  const want = normalizeLabel(apartment);
  const matched = names.filter((name) => {
    const n = normalizeLabel(name);
    return n === want || n.includes(want) || want.includes(n);
  });

  if (matched.length === 1) {
    return { ok: true, apartmentName: matched[0], calendarSlug };
  }
  if (matched.length > 1) {
    const studioWanted = /\bstudio\b/.test(want);
    const studio = matched.filter((name) => /mode studio/i.test(name));
    const standard = matched.filter((name) => !/mode studio/i.test(name));
    if (studioWanted && studio.length === 1) {
      return { ok: true, apartmentName: studio[0], calendarSlug };
    }
    if (!studioWanted && standard.length === 1 && studio.length === 0) {
      return { ok: true, apartmentName: standard[0], calendarSlug };
    }
    return {
      ok: false,
      code: REFUSAL.AMBIGUOUS_UNIT,
      error: 'apartment matches more than one tariff for this unit',
      apartmentNames: matched,
    };
  }

  return {
    ok: false,
    code: REFUSAL.AMBIGUOUS_UNIT,
    error: 'apartment and calendarSlug do not identify one unit',
    apartmentNames: names,
  };
}

function eventOccupiesStay(event, calendarSlug, startDate, endDate) {
  if (String(event.id || '') !== calendarSlug) return false;
  const evStart = String(event.start || '').trim();
  const evEnd = String(event.end || '').trim();
  if (!evStart) return false;

  // Staff blocks are stored as start === end (the blocked night).
  if (String(event.type || '') === 'blocked' && (!evEnd || evEnd <= evStart)) {
    return evStart >= startDate && evStart < endDate;
  }

  const exclusiveEnd = evEnd || evStart;
  return evStart < endDate && startDate < exclusiveEnd;
}

function occupancyVerdict(events, calendarSlug, startDate, endDate) {
  let blocked = false;
  let occupied = false;
  for (const event of events) {
    if (!eventOccupiesStay(event, calendarSlug, startDate, endDate)) continue;
    if (String(event.type || '') === 'blocked') blocked = true;
    else occupied = true;
  }
  if (occupied) return 'OCCUPE';
  if (blocked) return 'BLOQUE';
  return 'LIBRE';
}

async function loadPublicCalendar(db) {
  const snap = await db
    .collection('public_calendar')
    .where('type', 'in', ['reservation', 'blocked'])
    .get();
  return snap.docs.map((d) => d.data() || {});
}

async function findOpenProspectsForPhone(db, phone) {
  const key = phoneMatchKey(phone);
  if (!key) return [];
  const snap = await db.collection('prospects').where('status', 'in', OPEN_PROSPECT_STATUSES).get();
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() || {}) }))
    .filter(
      (row) =>
        OPEN_PROSPECT_STATUSES.includes(String(row.status || '')) && phoneMatchKey(row.phone) === key
    );
}

function ymdOrEmpty(value) {
  const raw = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
}

/** Half-open stay windows [start, end) overlap when each start is before the other end. */
function stayDatesOverlap(startA, endA, startB, endB) {
  const aStart = ymdOrEmpty(startA);
  const aEnd = ymdOrEmpty(endA);
  const bStart = ymdOrEmpty(startB);
  const bEnd = ymdOrEmpty(endB);
  if (!aStart || !aEnd || !bStart || !bEnd) return false;
  return aStart < bEnd && bStart < aEnd;
}

/**
 * Same lodging: calendarSlug when the existing prospect has one; otherwise apartment.
 * Incoming save always has a resolved calendarSlug.
 */
function sameProspectLodging(existing, incoming) {
  const existingSlug = clampStr(String(existing.calendarSlug || ''), 80).toLowerCase();
  const incomingSlug = clampStr(String(incoming.calendarSlug || ''), 80).toLowerCase();
  if (existingSlug) {
    return Boolean(incomingSlug) && existingSlug === incomingSlug;
  }
  const existingApt = normalizeLabel(existing.apartmentName || existing.apartment || '');
  const incomingApt = normalizeLabel(incoming.apartmentName || incoming.apartment || '');
  return Boolean(existingApt && incomingApt && existingApt === incomingApt);
}

function isDuplicateOpenStay(existing, incoming) {
  return (
    sameProspectLodging(existing, incoming) &&
    stayDatesOverlap(existing.startDate, existing.endDate, incoming.startDate, incoming.endDate)
  );
}

function readBody(req) {
  return req.body && typeof req.body === 'object' ? req.body : {};
}

function pickName(body) {
  let firstName = clampStr(String(body.firstName ?? ''), 80);
  let lastName = clampStr(String(body.lastName ?? ''), 80);
  const fullName = clampStr(String(body.fullName ?? body.name ?? ''), 160);
  if (!lastName && fullName) {
    const split = splitFullName(fullName);
    lastName = clampStr(split.lastName, 80);
    if (!firstName) firstName = clampStr(split.firstName, 80);
  }
  return { firstName, lastName, fullName };
}

/**
 * @param {import('firebase-admin/firestore').Firestore} db
 * @param {import('firebase-functions').Request} req
 * @param {string} expectedKey
 */
async function handleWhatsAppProspectSave(db, req, expectedKey) {
  if (!verifyKey(req, expectedKey)) {
    logger.warn('[whatsappProspectSave] missing or invalid key');
    return refuse(401, REFUSAL.UNAUTHORIZED, 'unauthorized');
  }

  if (req.method !== 'POST') {
    return refuse(405, REFUSAL.METHOD_NOT_ALLOWED, 'method_not_allowed');
  }

  const body = readBody(req);
  const { firstName, lastName } = pickName(body);
  const phone = clampStr(String(body.phone ?? ''), 32);
  const apartment = clampStr(String(body.apartment ?? body.apartmentName ?? ''), 160);
  const calendarSlugRaw = clampStr(String(body.calendarSlug ?? body.unit ?? ''), 80);
  const startDate = clampStr(String(body.startDate ?? ''), 12);
  const endDate = clampStr(String(body.endDate ?? ''), 12);
  const email = clampStr(String(body.email ?? ''), 120);
  const notes = clampStr(String(body.notes ?? ''), 2000);

  const missing = [];
  if (!lastName) missing.push('lastName');
  if (!phone || phoneMatchKey(phone).length < 8) missing.push('phone');
  if (!apartment) missing.push('apartment');
  if (!calendarSlugRaw) {
    const units = candidateUnitsForApartment(apartment);
    if (units.length > 1) {
      return refuse(400, REFUSAL.AMBIGUOUS_UNIT, 'apartment has several units; calendarSlug is required', {
        units,
      });
    }
    missing.push('calendarSlug');
  }
  if (!startDate) missing.push('startDate');
  if (!endDate) missing.push('endDate');
  if (missing.length) {
    return refuse(400, REFUSAL.MISSING_FIELDS, 'required fields missing', { missing });
  }

  const unit = resolveUnit(apartment, calendarSlugRaw);
  if (!unit.ok) {
    return refuse(400, unit.code, unit.error, {
      units: unit.units,
      apartmentNames: unit.apartmentNames,
    });
  }

  const today = todayYmdDouala();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    return refuse(400, REFUSAL.INVALID_DATES, 'startDate and endDate must be YYYY-MM-DD');
  }
  if (startDate < today) {
    return refuse(400, REFUSAL.INVALID_DATES, 'startDate cannot be in the past');
  }
  const nights = countNights(startDate, endDate);
  if (nights <= 0) {
    return refuse(400, REFUSAL.INVALID_DATES, 'endDate must be after startDate');
  }

  let guestCount = 1;
  if (body.guestCount !== undefined && body.guestCount !== null && body.guestCount !== '') {
    const n = Number(body.guestCount);
    if (!Number.isFinite(n) || n < 1 || n > 20) {
      return refuse(400, REFUSAL.MISSING_FIELDS, 'guestCount invalid', { missing: ['guestCount'] });
    }
    guestCount = Math.floor(n);
  }

  let events;
  try {
    events = await loadPublicCalendar(db);
  } catch (e) {
    logger.error('[whatsappProspectSave] public_calendar read failed', e.message || e);
    return refuse(503, REFUSAL.CALENDAR_UNAVAILABLE, 'public_calendar unavailable');
  }

  const occupancy = occupancyVerdict(events, unit.calendarSlug, startDate, endDate);
  if (occupancy !== 'LIBRE') {
    return refuse(409, REFUSAL.NOT_LIBRE, 'unit is not LIBRE on public_calendar', { occupancy });
  }

  let openProspects;
  try {
    openProspects = await findOpenProspectsForPhone(db, phone);
  } catch (e) {
    logger.error('[whatsappProspectSave] prospect lookup failed', e.message || e);
    return refuse(503, REFUSAL.LOOKUP_UNAVAILABLE, 'prospect lookup unavailable');
  }
  const duplicateProspects = openProspects.filter((row) =>
    isDuplicateOpenStay(row, {
      calendarSlug: unit.calendarSlug,
      apartmentName: unit.apartmentName,
      startDate,
      endDate,
    })
  );
  if (duplicateProspects.length) {
    return refuse(
      409,
      REFUSAL.DUPLICATE_OPEN_PROSPECT,
      'open prospect already exists for this phone, lodging, and stay',
      {
        prospectIds: duplicateProspects.map((p) => p.id),
      }
    );
  }

  // Quoted night × nights. Deposit stays on the tariff, not inside totalStayPrice.
  const totalStayPrice = lodgingStayPrice(unit.apartmentName, nights);
  const nowIso = new Date().toISOString();
  const payload = {
    source: 'WHATSAPP',
    status: 'NOUVEAU',
    firstName,
    lastName,
    phone,
    email,
    apartmentName: unit.apartmentName,
    calendarSlug: unit.calendarSlug,
    startDate,
    endDate,
    totalStayPrice,
    guestCount,
    budget: 0,
    assignedTo: '',
    nextFollowUpDate: tomorrowYmdDouala(),
    notes,
    createdAt: nowIso,
    updatedAt: nowIso,
    authorUid: WHATSAPP_BOT_AUTHOR_UID,
  };

  try {
    const ref = await db.collection('prospects').add(payload);
    logger.info(
      `[whatsappProspectSave] created ${ref.id} — ${unit.calendarSlug} — ${startDate}→${endDate}`
    );
    return {
      status: 200,
      body: {
        ok: true,
        prospectId: ref.id,
        source: 'WHATSAPP',
        statusProspect: 'NOUVEAU',
        occupancy: 'LIBRE',
        apartmentName: unit.apartmentName,
        calendarSlug: unit.calendarSlug,
        startDate,
        endDate,
        clientConfirmation: 'skipped',
      },
    };
  } catch (e) {
    logger.error('[whatsappProspectSave] write failed', e.message || e);
    return { status: 500, body: { ok: false, code: 'WRITE_FAILED', error: 'write_failed' } };
  }
}

module.exports = {
  WHATSAPP_BOT_AUTHOR_UID,
  OPEN_PROSPECT_STATUSES,
  REFUSAL,
  handleWhatsAppProspectSave,
  resolveUnit,
  occupancyVerdict,
  phoneMatchKey,
  eventOccupiesStay,
  candidateUnitsForApartment,
  stayDatesOverlap,
  sameProspectLodging,
  isDuplicateOpenStay,
};
