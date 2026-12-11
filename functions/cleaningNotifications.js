'use strict';

/**
 * Alerte WhatsApp interne quand un rapport contrôle logement passe en ANOMALIE.
 * Canal WAHA — même destinataire ops que reçus / prospects (+237657507671).
 */

const { logger } = require('firebase-functions');
const {
  sendWahaText,
  TEAM_WHATSAPP_NOTIFY_PHONE,
  buildCleaningDeepLink,
} = require('./wahaClient');
const {
  meriteAlerteControle,
  shouldNotifyCleaningControleAlert,
  isAnomalieStatus,
} = require('./cleaningAlertRules');

function normalizeStatus(status) {
  return String(status || '')
    .normalize('NFC')
    .trim()
    .toUpperCase();
}

/**
 * @deprecated Préférer shouldNotifyCleaningControleAlert(beforeData, afterData).
 * @param {unknown} beforeStatus
 * @param {unknown} afterStatus
 */
function shouldNotifyCleaningAnomalie(beforeStatus, afterStatus) {
  return shouldNotifyCleaningControleAlert(
    beforeStatus != null ? { status: beforeStatus } : undefined,
    afterStatus != null ? { status: afterStatus } : undefined
  );
}

/**
 * @param {string} reportId
 * @param {Record<string, unknown>} data
 */
function buildCleaningAnomalieWhatsAppText(reportId, data) {
  const slug = String(data.calendarSlug || '').trim() || '—';
  const date = String(data.dateIntervention || '').trim() || '—';
  const menageId = String(data.menageId || '').trim() || '—';
  const agent1 = String(data.agentEtape1 || '').trim() || '—';
  const agent2 = String(data.agentEtape2 || '').trim() || '—';
  let feedback = String(data.feedback || '').trim().replace(/\s+/g, ' ');
  if (feedback.length > 220) feedback = `${feedback.slice(0, 217)}…`;
  if (!feedback) feedback = '—';
  const damages = String(data.damages || '').trim().replace(/\s+/g, ' ');
  const hasDamage =
    data.hasDamage === true ||
    data.hasDamage === 'true' ||
    data.hasDamage === 1 ||
    (!('hasDamage' in (data || {})) && damages.length >= 2);
  const link = buildCleaningDeepLink({
    menageId: menageId === '—' ? '' : menageId,
    calendarSlug: slug === '—' ? '' : slug,
    dateIntervention: date === '—' ? '' : date,
  });

  const lines = [
    `⚠️ *YameHome — alerte contrôle logement*`,
    ``,
    `*${slug}* · ${date}`,
    `Reçu lié : ${menageId}`,
    `Agents : ${agent1} / ${agent2}`,
    `Dégât / casse : ${hasDamage ? 'oui' : 'non'}`,
    `Compte-rendu : ${feedback}`,
  ];
  if (damages && !String(data.feedback || '').includes(damages)) {
    lines.push(`Ancien champ casse : ${damages.length > 160 ? `${damages.slice(0, 157)}…` : damages}`);
  }
  lines.push(``, `Ouvrir le rapport :`, link);
  if (reportId) {
    lines.push(``, `Ref : ${reportId}`);
  }
  return lines.join('\n');
}

/**
 * @param {object} opts
 * @param {string} opts.reportId
 * @param {Record<string, unknown>} opts.data
 * @param {Record<string, unknown>} [opts.beforeData]
 * @param {unknown} [opts.beforeStatus] — rétrocompat tests ; ignoré si beforeData fourni
 * @param {string} [opts.wahaBaseUrl]
 * @param {string} [opts.wahaApiKey]
 * @param {string} [opts.toPhone]
 * @param {boolean} [opts.dryRun]
 */
async function sendCleaningAnomalieWhatsApp(opts) {
  const {
    reportId,
    data,
    beforeData,
    beforeStatus,
    wahaBaseUrl,
    wahaApiKey,
    toPhone = TEAM_WHATSAPP_NOTIFY_PHONE,
    dryRun = false,
  } = opts || {};

  const resolvedBefore =
    beforeData !== undefined
      ? beforeData
      : beforeStatus !== undefined
        ? { status: beforeStatus }
        : undefined;

  const afterStatus = data && data.status;
  if (!shouldNotifyCleaningControleAlert(resolvedBefore, data)) {
    logger.info(
      `[cleaningWhatsApp] skip report=${reportId || '?'} beforeAlert=${meriteAlerteControle(resolvedBefore)} afterAlert=${meriteAlerteControle(data)} beforeStatus=${normalizeStatus(resolvedBefore && resolvedBefore.status) || '—'} afterStatus=${normalizeStatus(afterStatus) || '—'}`
    );
    return {
      ok: true,
      skipped: true,
      reason: 'not_controle_alert_transition',
      beforeStatus: normalizeStatus(resolvedBefore && resolvedBefore.status) || null,
      afterStatus: normalizeStatus(afterStatus) || null,
      beforeAlert: meriteAlerteControle(resolvedBefore),
      afterAlert: meriteAlerteControle(data),
    };
  }

  const text = buildCleaningAnomalieWhatsAppText(reportId || '', data || {});

  if (dryRun) {
    logger.info('[cleaningWhatsApp] dry-run', { toPhone, text });
    return { ok: true, dryRun: true, text, toPhone };
  }

  const result = await sendWahaText(
    wahaBaseUrl,
    wahaApiKey,
    toPhone,
    text,
    'cleaningWhatsApp'
  );

  if (!result.ok) {
    logger.warn(
      `[cleaningWhatsApp] non envoyé cleaning_reports/${reportId} — ${result.reason || 'unknown'}`
    );
  }

  return { ...result, text, toPhone };
}

module.exports = {
  sendCleaningAnomalieWhatsApp,
  buildCleaningAnomalieWhatsAppText,
  shouldNotifyCleaningAnomalie,
  shouldNotifyCleaningControleAlert,
  meriteAlerteControle,
  normalizeStatus,
};
