/**
 * Dry-run of the read-only prospect draft preparer.
 *   npx --yes tsx scripts/test-prospect-draft-preparer.mjs
 */
import { todayYmdCameroon } from '../src/utils/cameroonTime.ts';
import { getEmptyProspect } from '../src/utils/emptyProspect.ts';
import {
  isValidProspectDraft,
  parseStayNights,
  prepareProspectDraft,
  resolveApartmentQuery,
} from '../src/utils/prospectDraftPreparer.ts';

function assert(cond, msg) {
  if (!cond) {
    console.error('FAIL:', msg);
    process.exit(1);
  }
}

const NOW = new Date('2026-12-27T10:00:00.000Z');
const AUTHOR = 'staff-uid-test';

function occupancy(events) {
  return events;
}

function baseInput(overrides = {}) {
  return {
    name: 'Amina Ngo',
    phone: '690112233',
    apartmentOrSite: 'MODENA YAMEHOME - APPARTEMENT HAUT STANDING mode STUDIO',
    startDate: '2027-03-10',
    endDate: '2027-03-13',
    guestCount: 2,
    ...overrides,
  };
}

function prepare(input, ctx = {}) {
  return prepareProspectDraft(input, {
    authorUid: AUTHOR,
    now: NOW,
    occupancy: occupancy([]),
    prospects: [],
    prospectsReadable: true,
    ...ctx,
  });
}

// --- single unit free ---
{
  const result = prepare(baseInput());
  assert(result.verdict === 'LIBRE', `single unit free → LIBRE, got ${result.verdict}`);
  assert(result.draft.source === 'WHATSAPP', 'source WHATSAPP');
  assert(result.draft.calendarSlug === 'modena-haut-standing', 'modena slug');
  assert(result.draft.apartmentName.includes('MODENA'), 'modena apartment');
  assert(result.validForSave === true, 'draft matches isValidProspect');
  assert(isValidProspectDraft(result.draft), 'isValidProspectDraft');
  const empty = getEmptyProspect(AUTHOR);
  for (const key of Object.keys(empty)) {
    assert(key in result.draft, `draft has getEmptyProspect field ${key}`);
  }
  console.log('OK single unit free', JSON.stringify({ verdict: result.verdict, slug: result.draft.calendarSlug }));
}

// checkout day of a previous stay is free: [start, end)
{
  const result = prepare(baseInput({ startDate: '2027-03-13', endDate: '2027-03-15' }), {
    occupancy: [
      {
        id: 'modena-haut-standing',
        start: '2027-03-10',
        end: '2027-03-13',
        client: 'Depart',
        ref_id: 'RC-1',
        type: 'reservation',
        updatedAt: NOW.toISOString(),
      },
    ],
  });
  assert(result.verdict === 'LIBRE', `checkout day free, got ${result.verdict}`);
}

// --- ambiguous unit ---
{
  const studio = prepare(baseInput({ apartmentOrSite: 'Matera studio' }));
  assert(studio.verdict === 'INCOMPLET', `Matera studio ambiguous → INCOMPLET, got ${studio.verdict}`);
  assert(!studio.draft.calendarSlug, 'does not guess matera studio slug');
  const slugs = new Set(studio.candidates.map((c) => c.calendarSlug));
  assert(slugs.has('matera-studio') && slugs.has('matera-studio-superior'), 'lists both Matera studios');
}

{
  const explicit = prepare(baseInput({ apartmentOrSite: 'matera-studio' }));
  assert(explicit.verdict === 'LIBRE', `explicit matera-studio slug → LIBRE, got ${explicit.verdict}`);
  assert(explicit.draft.calendarSlug === 'matera-studio', 'explicit slug kept');
}

{
  const gallaghers = prepare(baseInput({ apartmentOrSite: 'Gallaghers chambre standard' }));
  assert(gallaghers.verdict === 'INCOMPLET', 'Gallaghers rooms ambiguous');
  assert(!gallaghers.draft.calendarSlug, 'does not guess Gallaghers room');
}

{
  const bare = prepare(baseInput({ apartmentOrSite: 'studio' }));
  assert(bare.verdict === 'INCOMPLET', 'bare studio → INCOMPLET');
  assert(!bare.draft.calendarSlug, 'bare studio not guessed');
}

{
  const fecafoot = resolveApartmentQuery('studio de fecafoot');
  const slugs = new Set(fecafoot.map((c) => c.calendarSlug));
  assert(slugs.has('rieti-terracotta') && slugs.has('rieti-emeraude'), 'fecafoot studio is Rieti');
  assert(!slugs.has('matera-studio') && !slugs.has('matera-studio-superior'), 'fecafoot is not Matera studio');
  const draft = prepare(baseInput({ apartmentOrSite: 'studio de fecafoot' }));
  assert(draft.verdict === 'INCOMPLET', 'studio de fecafoot still needs Terracotta vs Emeraude');
  assert(!String(draft.draft.calendarSlug).includes('matera'), 'draft slug is not matera');
}

// --- occupied dates ---
{
  const result = prepare(baseInput(), {
    occupancy: [
      {
        id: 'modena-haut-standing',
        start: '2027-03-12',
        end: '2027-03-14',
        client: 'Occupant',
        ref_id: 'RC-2',
        type: 'reservation',
        updatedAt: NOW.toISOString(),
      },
    ],
  });
  assert(result.verdict === 'OCCUPE', `occupied dates → OCCUPE, got ${result.verdict}`);
}

// --- blocked dates ---
{
  const result = prepare(baseInput(), {
    occupancy: [
      {
        id: 'modena-haut-standing',
        start: '2027-03-11',
        end: '2027-03-12',
        client: 'Fermé',
        ref_id: 'block_1',
        type: 'blocked',
        updatedAt: NOW.toISOString(),
      },
    ],
  });
  assert(result.verdict === 'BLOQUE', `blocked dates → BLOQUE, got ${result.verdict}`);
}

// --- open duplicate ---
{
  const result = prepare(baseInput(), {
    prospects: [
      {
        ...getEmptyProspect(AUTHOR),
        id: 'p-open',
        firstName: 'Amina',
        lastName: 'Ngo',
        phone: '237690112233',
        status: 'EN_NEGOCIATION',
        source: 'WHATSAPP',
      },
    ],
  });
  assert(result.verdict === 'DOUBLON', `open duplicate → DOUBLON, got ${result.verdict}`);
  assert(result.openDuplicates.length === 1, 'one open duplicate');
}

// --- unreadable calendar ---
{
  const result = prepare(baseInput(), { occupancy: null });
  assert(result.verdict === 'INCOMPLET', `unreadable calendar → INCOMPLET, got ${result.verdict}`);
  assert(result.verdict !== 'LIBRE', 'never invent LIBRE');
  assert(result.occupancyReadable === false, 'occupancyReadable false');
}

// missing start = today Douala; 3 semaines = 21 nights
{
  assert(parseStayNights('3 semaines') === 21, '3 semaines = 21 nights');
  const today = todayYmdCameroon(NOW);
  const result = prepare(
    baseInput({
      startDate: '',
      endDate: '',
      durationText: '3 semaines',
    })
  );
  assert(result.resolved.assumedStartToday === true, 'missing start assumed today');
  assert(result.resolved.startDate === today, `start is Douala today ${today}`);
  assert(result.resolved.nights === 21, `21 nights, got ${result.resolved.nights}`);
  assert(result.verdict === 'LIBRE', 'resolved duration can be LIBRE when calendar empty');
}

console.log('All prospect draft preparer checks passed.');
