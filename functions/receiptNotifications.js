'use strict';

/**
 * Alerte WhatsApp interne à la création d’un reçu (calendrier / formulaire).
 * Canal WAHA — même destinataire que l’alerte prospect.
 */

const { logger } = require('firebase-functions');
const {
  sendWahaText,
  TEAM_WHATSAPP_NOTIFY_PHONE,
  buildReceiptDeepLink,
} = require('./wahaClient');

function formatMoneyXaf(n) {
  if (n == null || n === '' || Number.isNaN(Number(n))) return null;
  try {
    return `${Number(n).toLocaleString('fr-FR')} FCFA`;
  } catch {
    return String(n);
  }
}

/**
 * @param {string} receiptDocId
 * @param {Record<string, unknown>} data
 */
function buildReceiptCreatedWhatsAppText(receiptDocId, data) {
  const client =
    `${String(data.firstName || '').trim()} ${String(data.lastName || '').trim()}`.trim() || '—';
  const phone = String(data.phone || '').trim() || '—';
  const apartment = String(data.apartmentName || data.calendarSlug || '').trim() || '—';
  const startDate = String(data.startDate || '').trim() || '—';
  const endDate = String(data.endDate || '').trim() || '—';
  const receiptId = String(data.receiptId || receiptDocId || '').trim() || '—';
  const status = String(data.status || '').trim() || '—';
  const price =
    formatMoneyXaf(data.totalStayPrice) ||
    formatMoneyXaf(data.amountPaid) ||
    null;
  const link = buildReceiptDeepLink(receiptId);

  return [
    `🧾 *YameHome — nouveau reçu*`,
    ``,
    `*${apartment}*`,
    `${startDate} → ${endDate}`,
    `Client : ${client}`,
    `Tél : ${phone}`,
    price ? `Montant : ${price}` : null,
    `Statut : ${status}`,
    `N° : ${receiptId}`,
    ``,
    `Ouvrir le reçu :`,
    link,
  ]
    .filter((l) => l != null)
    .join('\n');
}

/**
 * @param {object} opts
 * @param {string} opts.receiptDocId
 * @param {Record<string, unknown>} opts.data
 * @param {string} [opts.wahaBaseUrl]
 * @param {string} [opts.wahaApiKey]
 * @param {string} [opts.toPhone]
 * @param {boolean} [opts.dryRun]
 */
async function sendReceiptCreatedWhatsApp(opts) {
  const {
    receiptDocId,
    data,
    wahaBaseUrl,
    wahaApiKey,
    toPhone = TEAM_WHATSAPP_NOTIFY_PHONE,
    dryRun = false,
  } = opts || {};

  // Ne pas alerter pour une annulation créée telle quelle (cas rare).
  const status = String((data && data.status) || '').toUpperCase();
  if (status === 'ANNULE' || status === 'ANNULÉ') {
    logger.info(`[receiptWhatsApp] skip status=${status} receipts/${receiptDocId}`);
    return { ok: true, skipped: true, reason: 'annule' };
  }

  const text = buildReceiptCreatedWhatsAppText(receiptDocId, data || {});

  if (dryRun) {
    logger.info('[receiptWhatsApp] dry-run', { toPhone, text });
    return { ok: true, dryRun: true, text, toPhone };
  }

  const result = await sendWahaText(
    wahaBaseUrl,
    wahaApiKey,
    toPhone,
    text,
    'receiptWhatsApp'
  );

  if (!result.ok) {
    logger.warn(
      `[receiptWhatsApp] non envoyé receipts/${receiptDocId} — ${result.reason || 'unknown'}`
    );
  }

  return { ...result, text, toPhone };
}

module.exports = {
  sendReceiptCreatedWhatsApp,
  buildReceiptCreatedWhatsAppText,
};
