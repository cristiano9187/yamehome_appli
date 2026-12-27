import { TARIFS } from '../constants';
import type { Prospect } from '../types';
import { stayOccupiesDate } from './calendarAvailability';
import { todayYmdCameroon } from './cameroonTime';
import { findOpenProspects } from './contactDirectory';
import { getEmptyProspect } from './emptyProspect';
import { resolveProspectUnitSlug, ymdAddDays } from './prospectPlanning';
import type { PublicCalendarEvent } from './publicCalendar';

export type ProspectDraftVerdict = 'LIBRE' | 'OCCUPE' | 'BLOQUE' | 'INCOMPLET' | 'DOUBLON';

export interface ProspectDraftInput {
  name: string;
  phone: string;
  apartmentOrSite: string;
  calendarSlug?: string;
  startDate?: string;
  endDate?: string;
  /** Free text such as "3 semaines" or "21 nuits". Used when endDate is empty. */
  durationText?: string;
  guestCount?: number | string;
  notes?: string;
}

export interface ProspectDraftContext {
  authorUid: string;
  now?: Date;
  /** null = occupancy could not be read. Never invent LIBRE in that case. */
  occupancy: PublicCalendarEvent[] | null;
  prospects: Prospect[] | null;
  prospectsReadable?: boolean;
}

export interface UnitCandidate {
  apartmentName: string;
  calendarSlug: string;
}

export interface ProspectDraftResult {
  verdict: ProspectDraftVerdict;
  reasons: string[];
  draft: Prospect;
  validForSave: boolean;
  resolved: {
    apartmentName: string;
    calendarSlug: string;
    startDate: string;
    endDate: string;
    assumedStartToday: boolean;
    nights: number | null;
  };
  candidates: UnitCandidate[];
  occupancyEvents: PublicCalendarEvent[];
  openDuplicates: Prospect[];
  occupancyReadable: boolean;
}

const PROSPECT_SOURCES = new Set([
  'FACEBOOK',
  'AIRBNB',
  'BOOKING',
  'TELEPHONE',
  'WHATSAPP',
  'AUTRE',
  'SITE_WEB',
]);
const PROSPECT_STATUSES = new Set([
  'NOUVEAU',
  'A_RELANCER',
  'EN_NEGOCIATION',
  'CONVERTI',
  'PERDU',
  'ANNULE',
]);

/** Mirrors firestore.rules isValidProspect for the draft payload (id omitted). */
export function isValidProspectDraft(data: Prospect): boolean {
  if (!PROSPECT_SOURCES.has(data.source)) return false;
  if (!PROSPECT_STATUSES.has(data.status)) return false;
  if (typeof data.lastName !== 'string' || data.lastName.trim().length === 0) return false;
  if (typeof data.phone !== 'string' || data.phone.trim().length === 0) return false;
  if (typeof data.createdAt !== 'string' || data.createdAt.length === 0) return false;
  if (typeof data.updatedAt !== 'string' || data.updatedAt.length === 0) return false;
  if (typeof data.authorUid !== 'string' || data.authorUid.length === 0) return false;
  if (data.totalStayPrice != null && typeof data.totalStayPrice !== 'number') return false;
  return true;
}

function normalizeQuery(raw: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_/|,+]+/g, ' ')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitGuestName(raw: string): { firstName: string; lastName: string } {
  const parts = (raw || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: '', lastName: '' };
  if (parts.length === 1) return { firstName: '', lastName: parts[0]! };
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1]! };
}

export function parseStayNights(raw: string): number | null {
  const q = normalizeQuery(raw);
  if (!q) return null;
  const weeks = q.match(/(\d+)\s*semaines?/) || q.match(/(\d+)\s*weeks?/);
  if (weeks) {
    const n = parseInt(weeks[1]!, 10);
    return Number.isFinite(n) && n > 0 ? n * 7 : null;
  }
  const nights = q.match(/(\d+)\s*(nuits?|nights?)/);
  if (nights) {
    const n = parseInt(nights[1]!, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

function isYmd(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function allTarifRows(): UnitCandidate[] {
  const rows: UnitCandidate[] = [];
  for (const [apartmentName, data] of Object.entries(TARIFS)) {
    for (const calendarSlug of data.units || []) {
      rows.push({ apartmentName, calendarSlug });
    }
  }
  return rows;
}

function uniqueBySlugAndApartment(rows: UnitCandidate[]): UnitCandidate[] {
  const seen = new Set<string>();
  const out: UnitCandidate[] = [];
  for (const row of rows) {
    const key = `${row.apartmentName}|${row.calendarSlug}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

function uniqueSlugs(rows: UnitCandidate[]): string[] {
  return [...new Set(rows.map((r) => r.calendarSlug))];
}

function uniqueApartments(rows: UnitCandidate[]): string[] {
  return [...new Set(rows.map((r) => r.apartmentName))];
}

function rowsForApartment(apartmentName: string): UnitCandidate[] {
  const units = TARIFS[apartmentName]?.units || [];
  return units.map((calendarSlug) => ({ apartmentName, calendarSlug }));
}

function rowsForSlug(slug: string): UnitCandidate[] {
  return allTarifRows().filter((r) => r.calendarSlug === slug);
}

function matchApartmentKey(query: string): string | null {
  const q = normalizeQuery(query);
  if (!q) return null;
  for (const name of Object.keys(TARIFS)) {
    if (normalizeQuery(name) === q) return name;
  }
  return null;
}

function matchSlug(query: string): string | null {
  const raw = (query || '').trim().toLowerCase();
  if (!raw || /\s/.test(raw)) return null;
  const slugs = new Set(allTarifRows().map((r) => r.calendarSlug));
  return slugs.has(raw) ? raw : null;
}

function rietiRows(): UnitCandidate[] {
  return allTarifRows().filter((r) => r.apartmentName.startsWith('RIETI YAMEHOME'));
}

function materaRows(): UnitCandidate[] {
  return allTarifRows().filter((r) => r.apartmentName.startsWith('MATERA YAMEHOME'));
}

function studioRows(): UnitCandidate[] {
  return allTarifRows().filter(
    (r) => r.apartmentName.includes('mode STUDIO') || r.apartmentName.includes('STUDIO AMERICAIN')
  );
}

/**
 * Map a staff query to TARIFS rows. Ambiguous sets stay as several candidates.
 * "studio de fecafoot" is Rieti studio mode, never matera-studio.
 */
export function resolveApartmentQuery(query: string): UnitCandidate[] {
  const q = normalizeQuery(query);
  if (!q) return [];

  const exactApt = matchApartmentKey(query);
  if (exactApt) return rowsForApartment(exactApt);

  const exactSlug = matchSlug(query);
  if (exactSlug) return rowsForSlug(exactSlug);

  const mentionsFecafoot = /\b(fecafoot|rieti)\b/.test(q);
  const mentionsMatera = /\bmatera\b/.test(q);
  const mentionsModena = /\bmodena\b/.test(q);
  const mentionsGallaghers = /\b(gallaghers?|bangangte|bgt)\b/.test(q);
  const mentionsStudio = /\bstudio\b/.test(q);
  const mentionsTerracotta = /\bterracotta\b/.test(q);
  const mentionsEmeraude = /\bemeraude\b/.test(q);
  const mentionsDeluxe = /\bdeluxe\b/.test(q);
  const mentionsChambre = /\bchambre/.test(q);
  const mentionsCuisine = /\bcuisine\b/.test(q);
  const mentionsAmericain = /\bamericain\b/.test(q);
  const roomLetter = q.match(/\b([abc])\b/);
  const door103 = /\b103\b/.test(q) || /\bsuperior\b/.test(q);
  const door203 = /\b203\b/.test(q);

  if (mentionsFecafoot || mentionsTerracotta || mentionsEmeraude) {
    let rows = rietiRows();
    if (mentionsTerracotta) rows = rows.filter((r) => r.apartmentName.includes('TERRACOTTA'));
    if (mentionsEmeraude) rows = rows.filter((r) => r.apartmentName.includes('EMERAUDE'));
    if (mentionsStudio) rows = rows.filter((r) => r.apartmentName.includes('mode STUDIO'));
    else if (mentionsTerracotta || mentionsEmeraude) {
      rows = rows.filter((r) => !r.apartmentName.includes('mode STUDIO'));
    }
    return uniqueBySlugAndApartment(rows);
  }

  if (mentionsMatera || mentionsDeluxe || mentionsAmericain) {
    if (door103) return rowsForSlug('matera-studio-superior');
    if (door203 && (mentionsStudio || mentionsAmericain || mentionsMatera)) {
      return rowsForSlug('matera-studio');
    }
    if (mentionsChambre && roomLetter?.[1] === 'a') return rowsForSlug('matera-chambre-a');
    if (mentionsChambre && roomLetter?.[1] === 'b') return rowsForSlug('matera-chambre-b');
    if (mentionsChambre) {
      return rowsForApartment('MATERA YAMEHOME - CHAMBRE STANDARD');
    }
    if (mentionsDeluxe && mentionsStudio) {
      return rowsForApartment('MATERA YAMEHOME - APPARTEMENT DELUXE mode STUDIO');
    }
    if (mentionsDeluxe) {
      return uniqueBySlugAndApartment(
        materaRows().filter((r) => r.apartmentName.includes('DELUXE'))
      );
    }
    if (mentionsAmericain || mentionsStudio) {
      return rowsForApartment('MATERA YAMEHOME - STUDIO AMERICAIN');
    }
    return uniqueBySlugAndApartment(materaRows());
  }

  if (mentionsModena) {
    let rows = allTarifRows().filter((r) => r.apartmentName.startsWith('MODENA YAMEHOME'));
    if (mentionsStudio) rows = rows.filter((r) => r.apartmentName.includes('mode STUDIO'));
    else if (/\bappartement\b/.test(q) && !mentionsStudio) {
      rows = rows.filter((r) => !r.apartmentName.includes('mode STUDIO'));
    }
    return uniqueBySlugAndApartment(rows);
  }

  if (mentionsGallaghers || mentionsCuisine) {
    if (mentionsCuisine) return rowsForApartment('GALLAGHERS CITY - CHAMBRE STANDARD + CUISINE');
    if (roomLetter?.[1] === 'a' || roomLetter?.[1] === 'b' || roomLetter?.[1] === 'c') {
      return rowsForSlug(`bgt-standard-${roomLetter[1]}`);
    }
    if (mentionsChambre || /\bstandard\b/.test(q)) {
      return rowsForApartment('GALLAGHERS CITY - CHAMBRE STANDARD SIMPLE');
    }
    return uniqueBySlugAndApartment(
      allTarifRows().filter((r) => r.apartmentName.startsWith('GALLAGHERS CITY'))
    );
  }

  if (mentionsStudio) {
    // Bare "studio": Rieti / Modena studio mode and Matera studios. Never guess.
    return uniqueBySlugAndApartment(studioRows());
  }

  const loose = allTarifRows().filter((r) => normalizeQuery(r.apartmentName).includes(q));
  return uniqueBySlugAndApartment(loose);
}

function pickResolvedUnit(
  apartmentOrSite: string,
  calendarSlugRaw: string
): {
  apartmentName: string;
  calendarSlug: string;
  candidates: UnitCandidate[];
  ambiguous: boolean;
  unknown: boolean;
} {
  const explicitSlug = (calendarSlugRaw || '').trim();
  const query = (apartmentOrSite || '').trim();
  let candidates = query ? resolveApartmentQuery(query) : [];

  if (explicitSlug) {
    const slugRows = rowsForSlug(explicitSlug);
    if (slugRows.length === 0) {
      return { apartmentName: '', calendarSlug: '', candidates, ambiguous: false, unknown: true };
    }
    if (candidates.length > 0) {
      const narrowed = candidates.filter((c) => c.calendarSlug === explicitSlug);
      if (narrowed.length === 0) {
        return {
          apartmentName: '',
          calendarSlug: '',
          candidates: uniqueBySlugAndApartment([...candidates, ...slugRows]),
          ambiguous: true,
          unknown: false,
        };
      }
      candidates = narrowed;
    } else {
      candidates = slugRows;
    }
  }

  if (candidates.length === 0) {
    return {
      apartmentName: '',
      calendarSlug: '',
      candidates: [],
      ambiguous: false,
      unknown: !!query || !!explicitSlug,
    };
  }

  const slugs = uniqueSlugs(candidates);
  const apartments = uniqueApartments(candidates);

  if (slugs.length !== 1 || apartments.length !== 1) {
    return {
      apartmentName: apartments.length === 1 ? apartments[0]! : '',
      calendarSlug: slugs.length === 1 ? slugs[0]! : '',
      candidates,
      ambiguous: true,
      unknown: false,
    };
  }

  const apartmentName = apartments[0]!;
  const draftLike: Prospect = {
    ...getEmptyProspect('resolve'),
    apartmentName,
    calendarSlug: explicitSlug || '',
  };
  const calendarSlug = resolveProspectUnitSlug(draftLike) || slugs[0]!;
  return { apartmentName, calendarSlug, candidates, ambiguous: false, unknown: false };
}

function stayOverlapsEvent(startDate: string, endDate: string, event: PublicCalendarEvent): boolean {
  if (!event.start || !event.end) return false;
  if (!(startDate < event.end && event.start < endDate)) return false;
  let cursor = startDate > event.start ? startDate : event.start;
  const lastExclusive = endDate < event.end ? endDate : event.end;
  while (cursor < lastExclusive) {
    if (stayOccupiesDate(startDate, endDate, cursor) && stayOccupiesDate(event.start, event.end, cursor)) {
      return true;
    }
    cursor = ymdAddDays(cursor, 1);
  }
  return false;
}

function nightsBetween(startDate: string, endDate: string): number | null {
  if (!isYmd(startDate) || !isYmd(endDate) || endDate <= startDate) return null;
  let n = 0;
  let cursor = startDate;
  while (cursor < endDate) {
    n += 1;
    cursor = ymdAddDays(cursor, 1);
    if (n > 400) return null;
  }
  return n;
}

export function prepareProspectDraft(
  input: ProspectDraftInput,
  ctx: ProspectDraftContext
): ProspectDraftResult {
  const now = ctx.now || new Date();
  const isoNow = now.toISOString();
  const { firstName, lastName } = splitGuestName(input.name);
  const phone = (input.phone || '').trim();
  const reasons: string[] = [];

  const unit = pickResolvedUnit(input.apartmentOrSite || '', input.calendarSlug || '');

  let startDate = (input.startDate || '').trim();
  let assumedStartToday = false;
  if (!startDate) {
    startDate = todayYmdCameroon(now);
    assumedStartToday = true;
    reasons.push(`Date d'arrivée absente : aujourd'hui à Douala (${startDate}).`);
  } else if (!isYmd(startDate)) {
    reasons.push("Date d'arrivée invalide (attendu YYYY-MM-DD).");
    startDate = '';
  }

  let endDate = (input.endDate || '').trim();
  const durationNights = parseStayNights(input.durationText || '') ?? parseStayNights(input.endDate || '');
  if (!endDate && durationNights && startDate) {
    endDate = ymdAddDays(startDate, durationNights);
    reasons.push(`Durée « ${input.durationText || input.endDate} » = ${durationNights} nuits.`);
  }
  if (endDate && parseStayNights(endDate) && !isYmd(endDate) && durationNights && startDate) {
    endDate = ymdAddDays(startDate, durationNights);
  }
  if (endDate && !isYmd(endDate)) {
    reasons.push('Date de départ invalide (attendu YYYY-MM-DD).');
    endDate = '';
  }
  if (startDate && endDate && endDate <= startDate) {
    reasons.push('La date de départ doit être après l’arrivée (séjour [arrivée, départ)).');
    endDate = '';
  }

  const guestCountRaw = input.guestCount;
  let guestCount = 1;
  if (guestCountRaw !== undefined && guestCountRaw !== '') {
    const n = typeof guestCountRaw === 'number' ? guestCountRaw : parseInt(String(guestCountRaw), 10);
    if (Number.isFinite(n) && n > 0) guestCount = n;
  }

  const draft: Prospect = {
    ...getEmptyProspect(ctx.authorUid),
    source: 'WHATSAPP',
    status: 'NOUVEAU',
    firstName,
    lastName,
    phone,
    apartmentName: unit.ambiguous || unit.unknown ? '' : unit.apartmentName,
    calendarSlug: unit.ambiguous || unit.unknown ? '' : unit.calendarSlug,
    startDate,
    endDate,
    guestCount,
    notes: (input.notes || '').trim(),
    createdAt: isoNow,
    updatedAt: isoNow,
    authorUid: ctx.authorUid,
  };

  if (!lastName) reasons.push('Nom manquant.');
  if (!phone) reasons.push('Téléphone manquant.');
  if (unit.unknown) reasons.push('Logement ou site non reconnu dans TARIFS.');
  if (unit.ambiguous) {
    reasons.push('Unité ambiguë : préciser le logement et l’unité, sans deviner.');
  }
  if (!startDate || !endDate) reasons.push('Dates de séjour incomplètes.');

  const occupancyReadable = Array.isArray(ctx.occupancy);
  if (!occupancyReadable) {
    reasons.push('Occupation illisible (public_calendar) : ne pas conclure libre.');
  }

  const prospectsReadable = ctx.prospectsReadable !== false && Array.isArray(ctx.prospects);
  if (!prospectsReadable) {
    reasons.push('Liste des prospects illisible : doublon non vérifié.');
  }

  const identityOk = !!lastName && !!phone;
  const openDuplicates =
    prospectsReadable && identityOk
      ? findOpenProspects({ firstName, lastName, phone }, ctx.prospects || [])
      : [];

  let occupancyEvents: PublicCalendarEvent[] = [];
  let occupied = false;
  let blocked = false;
  const canCheckOccupancy =
    occupancyReadable && !unit.ambiguous && !unit.unknown && !!unit.calendarSlug && !!startDate && !!endDate;

  if (canCheckOccupancy) {
    const events = ctx.occupancy || [];
    for (const event of events) {
      const slug = (event.id || '').trim();
      if (slug !== unit.calendarSlug) continue;
      if (!event.start || !event.end || (event.type !== 'reservation' && event.type !== 'blocked')) {
        reasons.push('Événement public_calendar incomplet : occupation non tranchée.');
        return finish('INCOMPLET');
      }
      if (!stayOverlapsEvent(startDate, endDate, event)) continue;
      occupancyEvents.push(event);
      if (event.type === 'reservation') occupied = true;
      if (event.type === 'blocked') blocked = true;
    }
  }

  const incomplete =
    !lastName ||
    !phone ||
    unit.unknown ||
    unit.ambiguous ||
    !unit.calendarSlug ||
    !startDate ||
    !endDate ||
    !occupancyReadable ||
    !prospectsReadable;

  let verdict: ProspectDraftVerdict;
  if (incomplete) verdict = 'INCOMPLET';
  else if (openDuplicates.length > 0) verdict = 'DOUBLON';
  else if (occupied) verdict = 'OCCUPE';
  else if (blocked) verdict = 'BLOQUE';
  else verdict = 'LIBRE';

  if (verdict === 'DOUBLON') {
    reasons.push(`Prospect ouvert déjà présent pour ce contact (${openDuplicates.length}).`);
  }
  if (verdict === 'OCCUPE') reasons.push('Au moins une nuit du séjour est déjà réservée.');
  if (verdict === 'BLOQUE') reasons.push('Au moins une nuit du séjour est bloquée.');
  if (verdict === 'LIBRE') reasons.push('Aucune occupation ni blocage sur [arrivée, départ).');

  return finish(verdict);

  function finish(v: ProspectDraftVerdict): ProspectDraftResult {
    return {
      verdict: v,
      reasons,
      draft,
      validForSave: isValidProspectDraft(draft),
      resolved: {
        apartmentName: draft.apartmentName || '',
        calendarSlug: draft.calendarSlug || '',
        startDate,
        endDate,
        assumedStartToday,
        nights: startDate && endDate ? nightsBetween(startDate, endDate) : null,
      },
      candidates: unit.candidates,
      occupancyEvents,
      openDuplicates,
      occupancyReadable,
    };
  }
}

