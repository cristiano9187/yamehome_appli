'use strict';

/**
 * Règles « alerte contrôle » (orange planning) — miroir de src/cleaningReportUtils.ts
 * pour Cloud Functions (WhatsApp). Ne pas modifier sans aligner le client.
 */

/** @type {readonly string[]} */
const UNITS_SANS_ONDULEUR = Object.freeze([
  'bgt-standard-a',
  'bgt-standard-b',
  'bgt-standard-c',
  'bgt-cuisine',
]);

/**
 * @param {unknown} calendarSlug
 * @returns {boolean}
 */
function isOnduleurNonConcerne(calendarSlug) {
  if (!calendarSlug || typeof calendarSlug !== 'string') return false;
  return UNITS_SANS_ONDULEUR.includes(calendarSlug);
}

/**
 * @param {unknown} status
 * @returns {string}
 */
function cleaningStatusRaw(status) {
  return String(status || '')
    .normalize('NFC')
    .trim();
}

/**
 * @param {Record<string, unknown> | null | undefined} r
 * @returns {boolean}
 */
function effectueSignaleUnSouciTextuel(r) {
  if (!r || cleaningStatusRaw(r.status) !== 'EFFECTUÉ') return false;
  if (String(r.damages || '').trim().length >= 2) return true;
  let t = String(r.feedback || '').trim();
  if (t.length < 4) return false;
  t = t
    .replace(/\b(pas|aucun|aucune|rien)\s+d['’]?anomalie\b/gi, ' ')
    .replace(/\b(pas|aucun|aucune|sans)\s+problème\b/gi, ' ')
    .replace(/\baucun(e)?\s+souci\b/gi, ' ')
    .replace(/\brien\s+d['’]?anormal\b/gi, ' ')
    .replace(/\bsans\s+anomalie\b/gi, ' ')
    .replace(/\bne\s+manque\s+rien\b/gi, ' ')
    .replace(/\br\.?\s*a\.?\s*s\.?/gi, ' ');
  return (
    /\b(anomal(ie|ies)|problèm|défauts?|défaut|panne|cass(é|ée|es|e)\b|dégâts?|dégat|fuite|défectu|dysfonctionn|déconne|ne\s+marche\s+pas|ne\s+fonctionne\s+pas|h\.?\s*s\.?|hors\s+service|insalubr|moisiss|déchir|fissur|rayur|déboît|bouch|obstru|urgence|dangereu|douteux|plombier|électricien|té?chnic|technici|répar|remplac|doute|salete?s?|insatisf|décev|manque|absence|égratign|ébréch|fêle|odeur|traces?|désagréa|onduleur|batterie|backup|inverter|bip|alarme|autonomie|recharg)\b/gi.test(
      t
    ) || /\b(il|elle)\s+manque|manquent\b/gi.test(t)
  );
}

/**
 * @param {Record<string, unknown> | null | undefined} r
 * @returns {boolean}
 */
function effectueMeriteAffichageAlerte(r) {
  if (!r || cleaningStatusRaw(r.status) !== 'EFFECTUÉ') return false;
  if (effectueSignaleUnSouciTextuel(r)) return true;
  if (r.eau === 'NON' || r.courant === 'NON' || r.internet === 'NON') return true;
  const slug = r.calendarSlug;
  if (!isOnduleurNonConcerne(slug) && r.backupOnduleurFonctionne === 'NON') return true;
  if (r.serviettesPropresRangees === false) return true;
  if (!isOnduleurNonConcerne(slug) && r.backupBatterieBarres === 1) return true;
  return false;
}

/**
 * @param {unknown} status
 * @returns {boolean}
 */
function isAnomalieStatus(status) {
  return cleaningStatusRaw(status).toUpperCase() === 'ANOMALIE';
}

/**
 * Même condition que la cellule orange du planning (Contrôle).
 * @param {Record<string, unknown> | null | undefined} data
 * @returns {boolean}
 */
function meriteAlerteControle(data) {
  if (!data || typeof data !== 'object') return false;
  if (isAnomalieStatus(data.status)) return true;
  return effectueMeriteAffichageAlerte(data);
}

/**
 * WhatsApp : transition faux → vrai sur meriteAlerteControle (champs inclus).
 * @param {Record<string, unknown> | null | undefined} beforeData
 * @param {Record<string, unknown> | null | undefined} afterData
 * @returns {boolean}
 */
function shouldNotifyCleaningControleAlert(beforeData, afterData) {
  const after = meriteAlerteControle(afterData);
  if (!after) return false;
  return !meriteAlerteControle(beforeData);
}

module.exports = {
  UNITS_SANS_ONDULEUR,
  isOnduleurNonConcerne,
  effectueSignaleUnSouciTextuel,
  effectueMeriteAffichageAlerte,
  meriteAlerteControle,
  shouldNotifyCleaningControleAlert,
  isAnomalieStatus,
};