/**
 * One-night Matera standard prospect: nightly rate 17000 visible,
 * budget 0 is not the only price.
 *
 *   npx --yes tsx scripts/test-prospect-quoted-rate.mjs
 */

import { resolveProspectQuotedRate } from '../src/utils/prospectQuotedRate.ts';

function assert(cond, msg) {
  if (!cond) {
    console.error('FAIL:', msg);
    process.exit(1);
  }
}

const liveOldFiche = {
  apartmentName: 'MATERA YAMEHOME - CHAMBRE STANDARD',
  calendarSlug: 'matera-chambre-a',
  startDate: '2026-12-30',
  endDate: '2026-12-31',
  totalStayPrice: 22000,
  budget: 0,
};

const displayed = resolveProspectQuotedRate(liveOldFiche);
assert(displayed.nights === 1, 'one night stay');
assert(displayed.nightlyRate === 17000, `nightly rate must be 17000, got ${displayed.nightlyRate}`);
assert(displayed.lodgingTotal === 17000, `lodging total must be 17000, got ${displayed.lodgingTotal}`);
assert(displayed.deposit === 5000, `deposit must stay 5000, got ${displayed.deposit}`);
assert(displayed.storedTotalIncludesDeposit === true, 'legacy totalStayPrice 22000 includes deposit');
assert(displayed.budget === 0, 'stored budget stays 0');
assert(
  displayed.nightlyRate !== displayed.budget,
  'budget 0 must not be the only price shown',
);
assert(displayed.nightlyRate !== 22000, 'quoted night must not be replaced by night plus deposit');

const newSaveShape = resolveProspectQuotedRate({
  apartmentName: 'MATERA YAMEHOME - CHAMBRE STANDARD',
  startDate: '2026-12-30',
  endDate: '2026-12-31',
  totalStayPrice: 17000,
  budget: 0,
});
assert(newSaveShape.nightlyRate === 17000, 'new save nightly rate 17000');
assert(newSaveShape.lodgingTotal === 17000, 'new save lodging excludes deposit');
assert(newSaveShape.deposit === 5000, 'deposit shown apart from the night');
assert(newSaveShape.storedTotalIncludesDeposit === false, 'new save total is lodging only');
assert(newSaveShape.nightlyRate !== newSaveShape.budget, 'budget 0 is not the displayed price');

console.log('test-prospect-quoted-rate: ok');
