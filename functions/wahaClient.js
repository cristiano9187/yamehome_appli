'use strict';

/**
 * Client minimal WAHA (sendText) partagé tickets + alertes prospect / reçu.
 * Base URL typique : http://82.165.116.138:3000 — clé = secret Firebase WAHA_API_KEY.
 */

const { logger } = require('firebase-functions');

/** Domaine prod Appli V3 (custom domain — pas le preview Vercel). */
const APPLI_BASE_URL = 'https://app.yamehome.com';

/** Destinataire alertes internes réservation / reçu. */
const TEAM_WHATSAPP_NOTIFY_PHONE = '+237657507671';

function buildProspectDeepLink(prospectId) {
  const id = String(prospectId || '').trim();
  if (!id) return APPLI_BASE_URL;
  return `${APPLI_BASE_URL}/?view=prospects&prospectId=${encodeURIComponent(id)}`;
}

function buildReceiptDeepLink(receiptId) {
  const id = String(receiptId || '').trim();
  if (!id) return APPLI_BASE_URL;
  // Aligné prospect (`view=…`) ; le front ouvre aussi `?id=` seul (App.tsx loadData → view=form).
  return `${APPLI_BASE_URL}/?view=form&id=${encodeURIComponent(id)}`;
}

/**
 * Deep link contrôle logement / rapport ménage.
 * Front : `view=cleaning` + menageId (+ slug/date) → overlay lecture seule.
 * @param {{ menageId?: string, calendarSlug?: string, dateIntervention?: string }} opts
 */
function buildCleaningDeepLink(opts = {}) {
  const menageId = String(opts.menageId || '').trim();
  const slug = String(opts.calendarSlug || '').trim();
  const date = String(opts.dateIntervention || '').trim();
  if (!menageId) return APPLI_BASE_URL;
  const params = new URLSearchParams();
  params.set('view', 'cleaning');
  params.set('menageId', menageId);
  if (slug) params.set('slug', slug);
  if (date) params.set('date', date);
  return `${APPLI_BASE_URL}/?${params.toString()}`;
}

function digitsOnly(phone) {
  return String(phone || '').replace(/\D/g, '');
}

/** chatId WAHA style `2376…@c.us` (Cameroun 237 par défaut si 9 chiffres). */
function phoneToWahaChatId(phone) {
  let d = digitsOnly(phone);
  if (!d) return null;
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 9 && d.startsWith('6')) d = `237${d}`;
  if (d.length < 10) return null;
  return `${d}@c.us`;
}

/**
 * @param {string} wahaBaseUrl
 * @param {string} wahaApiKey
 * @param {string} phone
 * @param {string} text
 * @param {string} [logTag]
 * @returns {Promise<{ ok: boolean, reason?: string, chatId?: string }>}
 */
async function sendWahaText(wahaBaseUrl, wahaApiKey, phone, text, logTag = 'waha') {
  const base = String(wahaBaseUrl || '').replace(/\/$/, '');
  const key = String(wahaApiKey || '').trim();
  const chatId = phoneToWahaChatId(phone);
  if (!base || !key || !chatId) {
    return { ok: false, reason: 'waha_not_configured_or_bad_phone' };
  }

  const res = await fetch(`${base}/api/sendText`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Api-Key': key,
    },
    body: JSON.stringify({
      session: 'default',
      chatId,
      text,
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    logger.error(`[${logTag}] WAHA sendText failed`, res.status, body.slice(0, 300));
    return { ok: false, reason: `waha_http_${res.status}`, chatId };
  }

  logger.info(`[${logTag}] WhatsApp envoyé → ${chatId}`);
  return { ok: true, chatId };
}

/**
 * Envoie un fichier (PDF reçu, etc.) via WAHA `/api/sendFile`.
 * Même session / clé que `sendWahaText`.
 *
 * @param {string} wahaBaseUrl
 * @param {string} wahaApiKey
 * @param {string} phone
 * @param {{ dataBase64: string, filename: string, mimetype?: string, caption?: string }} file
 * @param {string} [logTag]
 * @returns {Promise<{ ok: boolean, reason?: string, chatId?: string }>}
 */
async function sendWahaFile(wahaBaseUrl, wahaApiKey, phone, file, logTag = 'waha') {
  const base = String(wahaBaseUrl || '').replace(/\/$/, '');
  const key = String(wahaApiKey || '').trim();
  const chatId = phoneToWahaChatId(phone);
  const dataBase64 = String(file && file.dataBase64 ? file.dataBase64 : '').replace(/\s/g, '');
  const filename = String(file && file.filename ? file.filename : 'document.pdf').trim() || 'document.pdf';
  const mimetype = String(file && file.mimetype ? file.mimetype : 'application/pdf').trim() || 'application/pdf';
  const caption = file && file.caption != null ? String(file.caption) : '';
  if (!base || !key || !chatId || !dataBase64) {
    return { ok: false, reason: 'waha_not_configured_or_bad_phone' };
  }

  const res = await fetch(`${base}/api/sendFile`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Api-Key': key,
    },
    body: JSON.stringify({
      session: 'default',
      chatId,
      caption: caption || undefined,
      file: {
        mimetype,
        filename,
        data: dataBase64,
      },
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    logger.error(`[${logTag}] WAHA sendFile failed`, res.status, body.slice(0, 300));
    return { ok: false, reason: `waha_http_${res.status}`, chatId };
  }

  logger.info(`[${logTag}] WhatsApp fichier envoyé → ${chatId}`);
  return { ok: true, chatId };
}

module.exports = {
  digitsOnly,
  phoneToWahaChatId,
  sendWahaText,
  sendWahaFile,
  APPLI_BASE_URL,
  TEAM_WHATSAPP_NOTIFY_PHONE,
  buildProspectDeepLink,
  buildReceiptDeepLink,
  buildCleaningDeepLink,
};
