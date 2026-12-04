'use strict';

/**
 * Lookup lecture seule `receipts` + `archives` par téléphone WhatsApp (n8n).
 * Auth : header X-Yamehome-Key = secret WHATSAPP_PROSPECT_LOOKUP_KEY (même clé que prospects).
 */

const crypto = require('crypto');
const { logger } = require('firebase-functions');
const {
  digitsOnly,
  normalizeWaPhoneQuery,
  expandCameroonPhoneForms,
  todayDouala,
  aggregateReceiptDocs,
  toStayInfo,
  MAX_IN_QUERY,
} = require('./whatsappReceiptLookupCore');

/**
 * @param {import('firebase-admin/firestore').Firestore} db
 * @param {string} phoneDigits
 * @param {string} today
 */
async function lookupReceiptsByPhone(db, phoneDigits, today) {
  const candidates = expandCameroonPhoneForms(phoneDigits);
  /** @type {Map<string, object>} */
  const byId = new Map();

  async function queryCollection(name) {
    if (!candidates.length) return;
    const chunk = candidates.slice(0, MAX_IN_QUERY);
    const snap = await db.collection(name).where('phone', 'in', chunk).get();
    snap.docs.forEach((doc) => {
      const data = doc.data() || {};
      byId.set(`${name}:${doc.id}`, {
        id: doc.id,
        ...data,
        _source: name,
      });
    });
  }

  await queryCollection('receipts');
  await queryCollection('archives');

  return aggregateReceiptDocs([...byId.values()], today);
}

/**
 * @param {import('firebase-admin/firestore').Firestore} db
 * @param {import('firebase-functions').Request} req
 * @param {string} expectedKey
 */
async function handleWhatsAppReceiptLookup(db, req, expectedKey) {
  const expected = String(expectedKey || '').trim();
  const headerKey = req.get('x-yamehome-key') || req.get('X-Yamehome-Key') || '';
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const qKey =
    (typeof req.query?.key === 'string' && req.query.key) ||
    (typeof body.key === 'string' ? body.key : '') ||
    headerKey;

  if (!expected || !qKey || expected.length !== String(qKey).trim().length) {
    logger.warn('[whatsappReceiptLookup] clé invalide ou absente');
    return { status: 401, body: { ok: false, error: 'unauthorized' } };
  }
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(qKey).trim(), 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    logger.warn('[whatsappReceiptLookup] clé invalide ou absente');
    return { status: 401, body: { ok: false, error: 'unauthorized' } };
  }

  const phoneRaw =
    (typeof req.query?.phone === 'string' && req.query.phone) ||
    (typeof body.phone === 'string' ? body.phone : '') ||
    '';
  const phoneDigits = phoneRaw ? normalizeWaPhoneQuery(phoneRaw) : '';
  if (!phoneDigits) {
    return { status: 400, body: { ok: false, error: 'phone_required' } };
  }

  const today =
    (typeof req.query?.today === 'string' && req.query.today) ||
    (typeof body.today === 'string' ? body.today : '') ||
    todayDouala();

  try {
    const result = await lookupReceiptsByPhone(db, phoneDigits, today);
    const stayInfo = toStayInfo(result, phoneDigits);
    return {
      status: 200,
      body: {
        ok: true,
        query: {
          phoneDigits: digitsOnly(phoneDigits),
          today,
          candidates: expandCameroonPhoneForms(phoneDigits),
        },
        ...result,
        stayInfo,
      },
    };
  } catch (e) {
    logger.error('[whatsappReceiptLookup]', e.message || e);
    return { status: 500, body: { ok: false, error: 'lookup_failed' } };
  }
}

module.exports = {
  handleWhatsAppReceiptLookup,
  lookupReceiptsByPhone,
  toStayInfo,
};
