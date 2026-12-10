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
  ],
  new Map([['emp1', 'Alice Ops']]),
  (email) => (email || '').toLowerCase() === 'admin@yamehome.com'
);
assert(opts.every((o) => o.email !== 'gardien@yamehome.com'), 'exclut gardien keybox');
assert(opts.some((o) => o.label === 'Alice Ops'), 'label employé lié');
assert(opts.length >= 2, 'pool agents non vide');

const emptyFallback = buildCleaningAgentOptions(
  [{ email: 'seul@yamehome.com', role: 'agent', keyboxGuardOnly: true }],
  new Map(),
  () => false
);
assert(emptyFallback.length === 0, 'aucun option si seulement gardiens → UI saisie libre');

assert(statusForCleaningSubmit('PRÉVU', 'planning') === 'PRÉVU', 'planning → PRÉVU');
assert(statusForCleaningSubmit('PRÉVU', 'validate') === 'EFFECTUÉ', 'validate depuis PRÉVU → EFFECTUÉ');
assert(statusForCleaningSubmit('ANOMALIE', 'validate') === 'ANOMALIE', 'validate garde ANOMALIE');
assert(statusForCleaningSubmit('REPORTÉ', 'validate') === 'REPORTÉ', 'validate garde REPORTÉ');
assert(statusForCleaningSubmit('EFFECTUÉ', 'validate') === 'EFFECTUÉ', 'validate garde EFFECTUÉ');

console.log('OK — compte-rendu unifié / hasDamage / legacy damages / sélecteurs agents / effectué auto');
