/**
 * Tests migration douce compte-rendu unifié + flag hasDamage.
 *   node scripts/test-cleaning-compte-rendu.mjs
 */
import {
  normalizeCleaningReport,
  canonicalizeCleaningReportFields,
  legacyDamagesDisplayNote,
  effectuéSignaleUnSouciTextuel,
  statusForCleaningSubmit,
  normalizeZoneValue,
  zonesAllAnswered,
  zonesHasPasOk,
  cleaningCalendarTone,
  effectuéMériteAffichageAlerte,
} from '../src/cleaningReportUtils';
import { buildCleaningAgentOptions } from '../src/constants';

function assert(cond, msg) {
  if (!cond) {
    console.error('FAIL:', msg);
    process.exit(1);
  }
}

const legacy = normalizeCleaningReport({
  menageId: 'YH-1',
  calendarSlug: 'modena',
  dateIntervention: '2026-12-10',
  agentEtape1: 'A',
  agentEtape2: 'B',
  status: 'EFFECTUÉ',
  feedback: 'Logement propre, serviettes OK, internet OK.',
  damages: 'Verre cassé dans la cuisine',
  createdAt: new Date().toISOString(),
});
assert(legacy.hasDamage === true, 'legacy damages → hasDamage true');
assert(legacyDamagesDisplayNote(legacy) === 'Verre cassé dans la cuisine', 'legacy note visible');
assert(effectuéSignaleUnSouciTextuel(legacy) === true, 'legacy damages → orange textuel');

const flagged = normalizeCleaningReport({
  menageId: 'YH-2',
  calendarSlug: 'modena',
  dateIntervention: '2026-12-10',
  agentEtape1: 'A',
  agentEtape2: 'B',
  status: 'EFFECTUÉ',
  feedback: 'Passage OK, petit éclat sur la table signalé ici.',
  hasDamage: true,
  damages: '',
  createdAt: new Date().toISOString(),
});
assert(flagged.hasDamage === true, 'explicit hasDamage true');
assert(legacyDamagesDisplayNote(flagged) === '', 'pas de note legacy si damages vide');
assert(effectuéSignaleUnSouciTextuel(flagged) === true, 'hasDamage → orange textuel');

const clean = normalizeCleaningReport({
  menageId: 'YH-3',
  calendarSlug: 'modena',
  dateIntervention: '2026-12-10',
  agentEtape1: 'A',
  agentEtape2: 'B',
  status: 'EFFECTUÉ',
  feedback: 'Tout est en ordre, logement prêt pour le prochain séjour.',
  hasDamage: false,
  damages: '',
  createdAt: new Date().toISOString(),
});
assert(clean.hasDamage === false, 'hasDamage false');
assert(effectuéSignaleUnSouciTextuel(clean) === false, 'pas de faux positif orange sans dégât');

const written = canonicalizeCleaningReportFields({
  ...flagged,
  damages: 'ne doit plus être écrit',
});
assert(written.damages === '', 'canonicalize vide damages');
assert(written.hasDamage === true, 'canonicalize conserve hasDamage');

const overlapped = normalizeCleaningReport({
  menageId: 'YH-4',
  calendarSlug: 'modena',
  dateIntervention: '2026-12-10',
  agentEtape1: 'A',
  agentEtape2: 'B',
  status: 'ANOMALIE',
  feedback: 'Verre cassé dans la cuisine — remplacé.',
  damages: 'Verre cassé dans la cuisine',
  createdAt: new Date().toISOString(),
});
assert(legacyDamagesDisplayNote(overlapped) === '', 'pas de doublon si damages déjà dans feedback');

const opts = buildCleaningAgentOptions(
  [
    {
      email: 'gardien@yamehome.com',
      role: 'agent',
      keyboxGuardOnly: true,
    },
    {
      email: 'ops@yamehome.com',
      role: 'agent',
      linkedEmployeeId: 'emp1',
      canCreateTickets: true,
    },
    {
      email: 'admin@yamehome.com',
      role: 'admin',
    },
    {
      email: 'yamehome.yaounde@gmail.com',
      role: 'admin',
    },
    {
      email: 'steve.agent@yamehome.com',
      role: 'agent',
      // pas de linkedEmployeeId ni canCreateTickets → exclu du pool tickets, inclus ici
    },
    {
      email: 'edwige.a@yamehome.com',
      role: 'agent',
      linkedEmployeeId: 'emp-edwige',
    },
    {
      email: 'edwige.b@yamehome.com',
      role: 'agent',
      linkedEmployeeId: 'emp-edwige',
    },
  ],
  new Map([
    ['emp1', 'Alice Ops'],
    ['emp-edwige', 'Edwige Kouayep'],
  ]),
  (email) => (email || '').toLowerCase() === 'admin@yamehome.com',
  [{ id: 'emp-steve', name: 'Steve', active: true }]
);
assert(opts.every((o) => o.email !== 'gardien@yamehome.com'), 'exclut gardien keybox');
assert(
  opts.every((o) => o.email !== 'yamehome.yaounde@gmail.com'),
  'exclut compte réception yamehome.yaounde'
);
assert(opts.some((o) => o.label === 'Alice Ops'), 'label employé lié');
assert(opts.some((o) => o.label === 'Steve' || o.email === 'steve.agent@yamehome.com'), 'inclut Steve');
assert(
  opts.filter((o) => o.label === 'Edwige Kouayep').length === 1,
  'dédup Edwige (même linkedEmployeeId)'
);
assert(opts.length >= 3, 'pool agents non vide');

const emptyFallback = buildCleaningAgentOptions(
  [{ email: 'seul@yamehome.com', role: 'agent', keyboxGuardOnly: true }],
  new Map(),
  () => false
);
assert(emptyFallback.length === 0, 'aucun option si seulement gardiens → UI saisie libre');

const employeeOnlySteve = buildCleaningAgentOptions(
  [{ email: 'yamehome.yaounde@gmail.com', role: 'admin' }],
  new Map(),
  () => false,
  [
    { id: 'e1', name: 'Steve N.', active: true },
    { id: 'e2', name: 'Ancien', active: false },
  ]
);
assert(employeeOnlySteve.some((o) => o.label === 'Steve N.'), 'employé actif Steve sans whitelist');
assert(employeeOnlySteve.every((o) => o.label !== 'Ancien'), 'employé inactif exclu');
assert(
  employeeOnlySteve.every((o) => o.email !== 'yamehome.yaounde@gmail.com'),
  'réception exclue même si admin'
);

const djaniSteveOpts = buildCleaningAgentOptions(
  [
    { email: 'djanitonag@yamehome.com', role: 'agent' },
    { email: 'zebazesteve948@yamehome.com', role: 'agent' },
    { email: 'zebaze.steve@yamehome.com', role: 'agent', linkedEmployeeId: 'emp-zebaze' },
    { email: 'ops@yamehome.com', role: 'agent', linkedEmployeeId: 'emp1', canCreateTickets: true },
  ],
  new Map([
    ['emp1', 'Alice Ops'],
    ['emp-zebaze', 'Zebaze steve'],
  ]),
  () => false
);
assert(
  djaniSteveOpts.some((o) => o.label === 'Djani Tonag'),
  'djanitonag affiché comme Djani Tonag'
);
assert(
  djaniSteveOpts.every((o) => o.label !== 'djanitonag'),
  'pas de username collé djanitonag'
);
assert(
  djaniSteveOpts.every((o) => o.email !== 'zebazesteve948@yamehome.com' && o.label !== 'zebazesteve948'),
  'exclut zebazesteve948 (username + chiffres)'
);
assert(
  djaniSteveOpts.some((o) => o.label === 'Zebaze steve'),
  'conserve le vrai nom Zebaze steve'
);

assert(statusForCleaningSubmit('PRÉVU', 'planning') === 'PRÉVU', 'planning → PRÉVU');
assert(statusForCleaningSubmit('PRÉVU', 'validate') === 'EFFECTUÉ', 'validate depuis PRÉVU → EFFECTUÉ');
assert(statusForCleaningSubmit('ANOMALIE', 'validate') === 'ANOMALIE', 'validate garde ANOMALIE');
assert(statusForCleaningSubmit('REPORTÉ', 'validate') === 'REPORTÉ', 'validate garde REPORTÉ');
assert(statusForCleaningSubmit('EFFECTUÉ', 'validate') === 'EFFECTUÉ', 'validate garde EFFECTUÉ');

assert(normalizeZoneValue(true) === 'OK', 'legacy true → OK');
assert(normalizeZoneValue(false) === '', 'legacy false → vide (pas pré-coché)');
assert(normalizeZoneValue('OK') === 'OK', 'OK inchangé');
assert(normalizeZoneValue('PAS_OK') === 'PAS_OK', 'PAS_OK inchangé');
assert(normalizeZoneValue(undefined) === '', 'absent → vide');

const zonesOk = {
  checkEntreeSalon: 'OK',
  checkCuisine: 'OK',
  checkChambres: 'OK',
  checkSdb: 'OK',
};
assert(zonesAllAnswered(zonesOk) === true, '4 zones OK → answered');
assert(zonesHasPasOk(zonesOk) === false, 'pas de PAS_OK');

const zonesMixed = {
  checkEntreeSalon: 'OK',
  checkCuisine: 'PAS_OK',
  checkChambres: 'OK',
  checkSdb: '',
};
assert(zonesAllAnswered(zonesMixed) === false, 'zone vide → not answered');
assert(zonesHasPasOk(zonesMixed) === true, 'détecte PAS_OK');

const legacyZones = normalizeCleaningReport({
  menageId: 'YH-Z',
  calendarSlug: 'modena',
  dateIntervention: '2026-12-10',
  agentEtape1: 'A',
  agentEtape2: 'B',
  status: 'EFFECTUÉ',
  feedback: 'Passage OK, logement prêt pour le prochain séjour client.',
  checkEntreeSalon: true,
  checkCuisine: true,
  checkChambres: true,
  checkSdb: true,
  createdAt: new Date().toISOString(),
});
assert(legacyZones.checkEntreeSalon === 'OK', 'normalize legacy bool zones');
assert(zonesAllAnswered(legacyZones) === true, 'legacy all true → answered');

const withPhoto = normalizeCleaningReport({
  menageId: 'YH-P',
  calendarSlug: 'modena',
  dateIntervention: '2026-12-10',
  agentEtape1: 'A',
  agentEtape2: 'B',
  status: 'ANOMALIE',
  feedback: 'Fuite visible sous évier, photo jointe pour le suivi.',
  photoUrl: 'https://example.com/p.jpg',
  photoStoragePath: 'cleaning_attachments/x/p.jpg',
  checkEntreeSalon: 'OK',
  checkCuisine: 'PAS_OK',
  checkChambres: 'OK',
  checkSdb: 'OK',
  createdAt: new Date().toISOString(),
});
assert(withPhoto.photoUrl === 'https://example.com/p.jpg', 'photoUrl normalisé');
assert(zonesHasPasOk(withPhoto) === true, 'photo case PAS_OK');

const canonTowels = canonicalizeCleaningReportFields({
  ...withPhoto,
  nombreServiettes: 4,
  serviettesPropresRangees: false,
  hasDamage: true,
  damages: 'legacy',
});
assert(canonTowels.serviettesPropresRangees === true, 'canonicalize serviettes sans checkbox');
assert(canonTowels.damages === '', 'canonicalize vide damages');

assert(cleaningCalendarTone(null) === null, 'tone null sans rapport');
assert(cleaningCalendarTone(withPhoto) === 'issue', 'ANOMALIE → issue');
assert(
  cleaningCalendarTone({ ...legacyZones, status: 'PRÉVU' }) === 'planned',
  'PRÉVU → planned'
);
assert(cleaningCalendarTone(legacyZones) === 'ok', 'EFFECTUÉ propre → ok');
const effectueIssue = normalizeCleaningReport({
  ...legacyZones,
  checkCuisine: 'PAS_OK',
  feedback: 'Cuisine Pas OK : plaque sale, à reprendre avant prochain client.',
});
assert(effectuéMériteAffichageAlerte(effectueIssue) === true, 'PAS_OK mérite alerte');
assert(cleaningCalendarTone(effectueIssue) === 'issue', 'EFFECTUÉ + PAS_OK → issue');
assert(
  cleaningCalendarTone({ ...legacyZones, status: 'REPORTÉ' }) === 'postponed',
  'REPORTÉ → postponed'
);

console.log('OK — compte-rendu / zones / polish / calendrier tone');
