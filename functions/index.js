/**
 * YameHome — Cloud Function d'archivage automatique
 *
 * Tourne chaque nuit à 02h00 (heure Yaoundé, Africa/Douala = UTC+1).
 * Copie dans 'archives' les réservations VALIDE dont la date de fin est passée,
 * et les retire de 'public_calendar'.
 */

'use strict';

const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentCreated, onDocumentUpdated, onDocumentWritten } = require('firebase-functions/v2/firestore');
const { defineSecret } = require('firebase-functions/params');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { logger } = require('firebase-functions');
const {
  sendProspectCreatedEmail,
  sendProspectConfirmationEmail,
  sendProspectCreatedWhatsApp,
  prospectCreatedNotificationPlan,
} = require('./prospectNotifications');
const { sendReceiptCreatedWhatsApp } = require('./receiptNotifications');
const { sendReceiptCopyToClient, SMTP_FROM_EMAIL } = require('./receiptCopySend');
const { sendCleaningAnomalieWhatsApp } = require('./cleaningNotifications');
const { detectNewCheckIns, sendCheckInValidatedEmail } = require('./checkInNotifications');
const { notifyTicketAssignee, notifyTicketComment } = require('./ticketNotifications');
const { handleWhatsAppProspectLookup } = require('./whatsappProspectLookup');
const { handleWhatsAppProspectFeed } = require('./whatsappProspectFeed');
const { handleCalendarOccupancyFeed } = require('./calendarOccupancyFeed');
const { handleWhatsAppAdminNote } = require('./whatsappAdminNote');
const { handleWhatsAppProspectContext } = require('./whatsappProspectContext');
const { handleWhatsAppMediaProofExtract } = require('./whatsappMediaProofExtract');
const { handleWhatsAppReceiptLookup } = require('./whatsappReceiptLookup');
const { handleWhatsAppProspectSave } = require('./whatsappProspectSave');
const {
  ALLOWED_CALENDAR_SLUGS,
  resolveApartmentName,
  getRateForApartment,
  countNights,
  tomorrowYmdDouala,
} = require('./pricing');

const DB_ID = 'ai-studio-469b45b3-ddc0-4c8a-9d44-563700ba9c68';
const REGION = 'europe-west1';

const app = initializeApp();
/** Base Firestore nommée (même ID que le client web). */
const db = getFirestore(app, DB_ID);

/** Expéditeur et destinataire des alertes prospects (fixe — évite les fuites via .env au déploiement). */
const PROSPECT_SMTP_FROM_EMAIL = 'yamehome.yaounde@gmail.com';
const PROSPECT_NOTIFY_EMAIL = 'yamehome.yaounde@gmail.com';

const prospectSmtpPass = defineSecret('PROSPECT_SMTP_APP_PASSWORD');
const whatsappProspectLookupKey = defineSecret('WHATSAPP_PROSPECT_LOOKUP_KEY');
/** Clé API Google AI Studio / Gemini pour lecture image/PDF (preuves paiement WhatsApp). */
const whatsappMediaGeminiKey = defineSecret('WHATSAPP_MEDIA_GEMINI_KEY');
/** Même valeur que le header X-Api-Key WAHA dans n8n (téléchargement /api/files/ côté Cloud). */
const wahaApiKey = defineSecret('WAHA_API_KEY');
/** Base URL publique WAHA (sendText) — alignée docs/WHATSAPP_MEDIA_PROOF.md */
const WAHA_SEND_BASE_URL = 'http://82.165.116.138:3000';

/** Même chaîne pour tous les prospects créés depuis le site (pas un UID Firebase réel). */
const WEBSITE_PROSPECT_AUTHOR_UID = 'yamehome-site-public';

function todayYmdDouala() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Douala',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

function clampStr(s, max) {
  if (typeof s !== 'string') return '';
  const t = s.trim();
  return t.length > max ? t.slice(0, max) : t;
}

const MAIN_ADMIN_EMAILS = new Set(['christian.yamepi@gmail.com', 'cyamepi@gmail.com']);

/** Même règle d’accès que Firestore `isAgent()` : staff approuvé uniquement. */
async function assertStaffCaller(auth) {
  if (!auth || !auth.uid) {
    throw new HttpsError('unauthenticated', 'Connexion requise');
  }
  const email = String((auth.token && auth.token.email) || '')
    .trim()
    .toLowerCase();
  if (MAIN_ADMIN_EMAILS.has(email)) return;

  const userSnap = await db.collection('users').doc(auth.uid).get();
  if (userSnap.exists) {
    const u = userSnap.data() || {};
    if (u.isApproved === true || u.role === 'admin') return;
  }
  if (email) {
    const authz = await db.collection('authorized_emails').doc(email).get();
    if (authz.exists) return;
  }
  throw new HttpsError('permission-denied', 'Accès staff requis');
}

async function loadReceiptForCopy(receiptDocId) {
  const id = clampStr(String(receiptDocId || ''), 80);
  if (!id) return null;
  const byId = await db.collection('receipts').doc(id).get();
  if (byId.exists) return { id: byId.id, data: byId.data() || {} };
  const q = await db.collection('receipts').where('receiptId', '==', id).limit(1).get();
  if (!q.empty) return { id: q.docs[0].id, data: q.docs[0].data() || {} };
  return null;
}

/**
 * Pré-réservation depuis yamehome.com — écriture admin dans `prospects`.
 * Payload attendu : firstName, lastName, phone, calendarSlug, startDate, endDate,
 * isStudioMode?, guestCount?, email?, notes?, campaignSource?
 */
exports.submitWebsiteProspect = onCall(
  {
    region: REGION,
    cors: [
      'https://yamehome.com',
      'https://www.yamehome.com',
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    ],
  },
  async (request) => {
    const data = request.data || {};

    const firstName = clampStr(String(data.firstName ?? ''), 80);
    const lastName = clampStr(String(data.lastName ?? ''), 80);
    const phone = clampStr(String(data.phone ?? ''), 32);
    const email = clampStr(String(data.email ?? ''), 120);
    const calendarSlug = clampStr(String(data.calendarSlug ?? ''), 80);
    const startDate = clampStr(String(data.startDate ?? ''), 12);
    const endDate = clampStr(String(data.endDate ?? ''), 12);
    const notesExtra = clampStr(String(data.notes ?? ''), 2000);
    const campaignSource = clampStr(String(data.campaignSource ?? ''), 120);

    const isStudioMode = Boolean(data.isStudioMode);
    const guestCountRaw = data.guestCount;
    let guestCount = 1;
    if (guestCountRaw !== undefined && guestCountRaw !== null && guestCountRaw !== '') {
      const n=Number(guestCountRaw);
      if (!Number.isFinite(n) || n < 1 || n > 20) {
        throw new HttpsError('invalid-argument', 'guestCount invalide');
      }
      guestCount = Math.floor(n);
    }

    if (!lastName) throw new HttpsError('invalid-argument', 'Le nom est obligatoire');
    if (!phone || phone.replace(/\s/g, '').length < 8) {
      throw new HttpsError('invalid-argument', 'Numéro de téléphone invalide');
    }
    if (!calendarSlug || !ALLOWED_CALENDAR_SLUGS.has(calendarSlug)) {
      throw new HttpsError('invalid-argument', 'Logement non reconnu');
    }
    if (!startDate || !endDate) {
      throw new HttpsError('invalid-argument', 'Les dates de séjour sont obligatoires');
    }

    const today = todayYmdDouala();
    if (startDate < today) {
      throw new HttpsError('invalid-argument', 'La date d’arrivée ne peut pas être dans le passé');
    }

    const nights = countNights(startDate, endDate);
    if (nights <= 0) {
      throw new HttpsError('invalid-argument', 'La date de départ doit être après l’arrivée');
    }

    let apartmentName;
    try {
      apartmentName = resolveApartmentName(calendarSlug, isStudioMode);
    } catch (e) {
      logger.warn(e);
      throw new HttpsError('invalid-argument', 'Combinaison logement / mode studio invalide');
    }

    const rate = getRateForApartment(apartmentName, nights);
    if (!rate.prix || rate.prix <= 0) {
      throw new HttpsError('failed-precondition', 'Impossible de calculer le tarif');
    }

    const totalStayPrice = nights * rate.prix + rate.caution;

    const nowIso = new Date().toISOString();
    const nextFollowUpDate = tomorrowYmdDouala();

    const notesParts = [
      notesExtra || null,
      campaignSource ? `Source campagne (site): ${campaignSource}` : null,
      `Mode tarifaire: ${isStudioMode ? 'Studio' : 'Standard'}`,
      `Serveur — nuits: ${nights}, prix/nuit: ${rate.prix}, caution: ${rate.caution}`,
    ].filter(Boolean);

    const payload = {
      source: 'SITE_WEB',
      status: 'NOUVEAU',
      firstName,
      lastName,
      phone,
      email,
      apartmentName,
      calendarSlug,
      startDate,
      endDate,
      totalStayPrice,
      guestCount,
      budget: 0,
      assignedTo: '',
      nextFollowUpDate,
      notes: notesParts.join('\n'),
      createdAt: nowIso,
      updatedAt: nowIso,
      authorUid: WEBSITE_PROSPECT_AUTHOR_UID,
    };

    const ref = await db.collection('prospects').add(payload);
    logger.info(`[submitWebsiteProspect] créé ${ref.id} — ${calendarSlug} — ${startDate}→${endDate}`);

    return { ok: true, prospectId: ref.id };
  }
);

/**
 * Staff : envoie une copie PDF du reçu au client.
 * WhatsApp → téléphone enregistré sur le reçu uniquement.
 * E-mail → seulement si un e-mail est aussi enregistré.
 * N’envoie rien à la création du reçu (déclenché par le bouton).
 */
exports.sendReceiptCopyToClient = onCall(
  {
    region: REGION,
    cors: [
      'https://app.yamehome.com',
      'https://yamehome-appli.vercel.app',
      'https://cristiano9187.github.io',
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    ],
    secrets: [prospectSmtpPass, wahaApiKey],
    timeoutSeconds: 120,
    memory: '512MiB',
    invoker: 'public',
  },
  async (request) => {
    await assertStaffCaller(request.auth);

    const payload = request.data || {};
    const receiptDocId = clampStr(String(payload.receiptDocId || ''), 80);
    const pdfBase64 = typeof payload.pdfBase64 === 'string' ? payload.pdfBase64 : '';
    if (!receiptDocId) {
      throw new HttpsError('invalid-argument', 'receiptDocId requis');
    }
    if (!pdfBase64) {
      throw new HttpsError('invalid-argument', 'PDF du reçu requis');
    }

    const loaded = await loadReceiptForCopy(receiptDocId);
    if (!loaded) {
      throw new HttpsError('not-found', 'Reçu introuvable');
    }
    const data = loaded.data || {};
    const status = String(data.status || '').toUpperCase();
    if (status === 'ANNULE' || status === 'ANNULÉ') {
      throw new HttpsError('failed-precondition', 'Impossible d’envoyer un reçu annulé');
    }

    let smtp = null;
    try {
      const pass = String(prospectSmtpPass.value() || '')
        .trim()
        .replace(/\s/g, '');
      if (pass) smtp = { user: SMTP_FROM_EMAIL, pass };
    } catch (e) {
      logger.error('[receiptCopy] lecture secret SMTP impossible', e.message || e);
    }

    let wahaKey = '';
    try {
      wahaKey = String(wahaApiKey.value() || '').trim();
    } catch (e) {
      logger.error('[receiptCopy] lecture secret WAHA impossible', e.message || e);
    }

    logger.info(`[receiptCopy] envoi demandé receipts/${loaded.id} par ${request.auth.uid}`);

    const result = await sendReceiptCopyToClient({
      data,
      pdfBase64,
      wahaBaseUrl: WAHA_SEND_BASE_URL,
      wahaApiKey: wahaKey,
      smtp,
    });

    return {
      ok: result.ok,
      reason: result.reason || null,
      whatsapp: result.whatsapp,
      email: result.email,
      destinations: {
        phone: result.destinations.phone || '',
        email: result.destinations.email || result.destinations.emailRaw || '',
        missingPhone: result.destinations.missingPhone,
        missingEmail: result.destinations.missingEmail,
        sendWhatsApp: result.destinations.sendWhatsApp,
        sendEmail: result.destinations.sendEmail,
      },
    };
  }
);

/**
 * JSON complet des prospects (Firestore) pour injection prompt WhatsApp — comme le flux calendrier.
 */
exports.whatsappProspectFeed = onRequest(
  {
    region: REGION,
    secrets: [whatsappProspectLookupKey],
    cors: true,
    invoker: 'public',
  },
  async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.status(204).send('');
      return;
    }
    res.set('Cache-Control', 'no-store');
    try {
      const key = whatsappProspectLookupKey.value();
      const result = await handleWhatsAppProspectFeed(db, req, key);
      res.status(result.status).json(result.body);
    } catch (e) {
      logger.error('[whatsappProspectFeed] handler', e.message || e);
      res.status(500).json({ ok: false, error: 'internal' });
    }
  }
);

/**
 * Occupancy feed (public_calendar) for the n8n WhatsApp agent, cached 5 min and shared by all chats.
 * Same JSON array shape as the legacy `calendarFeed` service. See calendarOccupancyFeed.js.
 */
exports.calendarOccupancyFeed = onRequest(
  {
    region: REGION,
    cors: true,
    invoker: 'public',
    maxInstances: 2,
  },
  async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.status(204).send('');
      return;
    }
    res.set('Cache-Control', 'no-store');
    try {
      const result = await handleCalendarOccupancyFeed(db, req);
      res.set('X-Calendar-Cache', result.cacheState);
      res.status(result.status).json(result.body);
    } catch (e) {
      logger.error('[calendarOccupancyFeed] handler', e.message || e);
      res.status(500).json({ error: 'calendar_feed_failed' });
    }
  }
);

/**
 * NOTE admin : enrichit notes prospects + journal whatsapp_team_context (commande WhatsApp NOTE).
 * POST JSON { phone, note } — auth X-Yamehome-Key.
 */
exports.whatsappAdminNote = onRequest(
  {
    region: REGION,
    secrets: [whatsappProspectLookupKey],
    cors: true,
    invoker: 'public',
  },
  async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.status(204).send('');
      return;
    }
    res.set('Cache-Control', 'no-store');
    try {
      const key = whatsappProspectLookupKey.value();
      const result = await handleWhatsAppAdminNote(db, req, key);
      res.status(result.status).json(result.body);
    } catch (e) {
      logger.error('[whatsappAdminNote] handler', e.message || e);
      res.status(500).json({ ok: false, error: 'internal' });
    }
  }
);

/**
 * Contexte client pour l’IA (prospects matchés par téléphone + notes équipe).
 * GET ?phone=698557489 — auth X-Yamehome-Key.
 */
exports.whatsappProspectContext = onRequest(
  {
    region: REGION,
    secrets: [whatsappProspectLookupKey],
    cors: true,
    invoker: 'public',
  },
  async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.status(204).send('');
      return;
    }
    res.set('Cache-Control', 'no-store');
    try {
      const key = whatsappProspectLookupKey.value();
      const result = await handleWhatsAppProspectContext(db, req, key);
      res.status(result.status).json(result.body);
    } catch (e) {
      logger.error('[whatsappProspectContext] handler', e.message || e);
      res.status(500).json({ ok: false, error: 'internal' });
    }
  }
);

/**
 * Recherche prospects (lecture seule) pour l’assistant WhatsApp / n8n.
 * GET/POST — header X-Yamehome-Key ou query ?key= (même valeur que le secret).
 * Query/body: phone (recommandé), optionnel startDate, endDate, lastName.
 */
exports.whatsappProspectLookup = onRequest(
  {
    region: REGION,
    secrets: [whatsappProspectLookupKey],
    cors: true,
    invoker: 'public',
  },
  async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.status(204).send('');
      return;
    }
    res.set('Cache-Control', 'no-store');
    try {
      const key = whatsappProspectLookupKey.value();
      const result = await handleWhatsAppProspectLookup(db, req, key);
      res.status(result.status).json(result.body);
    } catch (e) {
      logger.error('[whatsappProspectLookup] handler', e.message || e);
      res.status(500).json({ ok: false, error: 'internal' });
    }
  }
);

/**
 * Reçus + archives par téléphone WhatsApp (séjour en cours / à venir / passé).
 * GET/POST ?phone= — auth X-Yamehome-Key (même secret que prospects).
 */
exports.whatsappReceiptLookup = onRequest(
  {
    region: REGION,
    secrets: [whatsappProspectLookupKey],
    cors: true,
    invoker: 'public',
  },
  async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.status(204).send('');
      return;
    }
    res.set('Cache-Control', 'no-store');
    try {
      const key = whatsappProspectLookupKey.value();
      const result = await handleWhatsAppReceiptLookup(db, req, key);
      res.status(result.status).json(result.body);
    } catch (e) {
      logger.error('[whatsappReceiptLookup] handler', e.message || e);
      res.status(500).json({ ok: false, error: 'internal' });
    }
  }
);

/**
 * Create a WHATSAPP prospect for the n8n bot.
 * POST JSON — auth X-Yamehome-Key (same secret as the other whatsapp* HTTP functions).
 * Writes prospects only. Does not send the client confirmation email.
 */
exports.whatsappProspectSave = onRequest(
  {
    region: REGION,
    secrets: [whatsappProspectLookupKey],
    cors: true,
    invoker: 'public',
  },
  async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.status(204).send('');
      return;
    }
    res.set('Cache-Control', 'no-store');
    try {
      const key = whatsappProspectLookupKey.value();
      const result = await handleWhatsAppProspectSave(db, req, key);
      res.status(result.status).json(result.body);
    } catch (e) {
      logger.error('[whatsappProspectSave] handler', e.message || e);
      res.status(500).json({ ok: false, error: 'internal' });
    }
  }
);

/**
 * Extraction structurée (Gemini vision) d’une image/PDF pour preuve de paiement — appelée depuis n8n après Evolution getBase64.
 * POST JSON : mimeType, base64, caption?, filename? — auth X-Yamehome-Key (même secret que whatsappProspectFeed).
 */
exports.whatsappMediaProofExtract = onRequest(
  {
    region: REGION,
    secrets: [whatsappProspectLookupKey, whatsappMediaGeminiKey, wahaApiKey],
    cors: true,
    invoker: 'public',
    memory: '512MiB',
    timeoutSeconds: 120,
  },
  async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.status(204).send('');
      return;
    }
    res.set('Cache-Control', 'no-store');
    try {
      const lookupKey = whatsappProspectLookupKey.value();
      const geminiKey = whatsappMediaGeminiKey.value();
      const wahaKey = wahaApiKey.value();
      const result = await handleWhatsAppMediaProofExtract(req, lookupKey, geminiKey, wahaKey);
      res.status(result.status).json(result.body);
    } catch (e) {
      logger.error('[whatsappMediaProofExtract] handler', e.message || e);
      res.status(500).json({ ok: false, error: 'internal' });
    }
  }
);

/**
 * Email + WhatsApp à chaque création de document dans `prospects` (app agent, site web, bot WhatsApp).
 * WhatsApp équipe → +237657507671 via WAHA (même secret que tickets).
 * Confirmation client : inchangée pour staff / site ; ignorée si authorUid = yamehome-whatsapp-bot.
 */
exports.onProspectCreatedSendEmail = onDocumentCreated(
  {
    document: 'prospects/{prospectId}',
    database: DB_ID,
    region: REGION,
    secrets: [prospectSmtpPass, wahaApiKey],
  },
  async (event) => {
    const prospectIdEarly = event.params?.prospectId;
    logger.info(`[prospectEmail] déclenché pour prospects/${prospectIdEarly || '?'}`);
    const snap = event.data;
    if (!snap) {
      logger.warn('[prospectEmail] événement sans données');
      return;
    }
    const prospectId = event.params.prospectId;
    const data = snap.data();
    const notifyPlan = prospectCreatedNotificationPlan(data);

    let pass = '';
    try {
      pass = prospectSmtpPass.value();
    } catch (e) {
      logger.error('[prospectEmail] lecture secret SMTP impossible', e.message || e);
    }
    if (!pass || !String(pass).trim()) {
      logger.warn('[prospectEmail] PROSPECT_SMTP_APP_PASSWORD vide — email non envoyé');
    } else {
      const smtpCredentials = {
        user: String(PROSPECT_SMTP_FROM_EMAIL).trim().toLowerCase(),
        pass: String(pass).trim().replace(/\s/g, ''),
      };

      if (notifyPlan.sendTeamEmail) {
        try {
          await sendProspectCreatedEmail({
            db,
            adminApp: app,
            prospectId,
            data,
            smtp: smtpCredentials,
            to: PROSPECT_NOTIFY_EMAIL,
          });
        } catch (e) {
          logger.error(
            '[prospectEmail] envoi notification interne échoué (prospect créé quand même)',
            e.message || e,
            e.stack
          );
        }
      }

      if (notifyPlan.sendClientConfirmation) {
        try {
          await sendProspectConfirmationEmail({
            prospectId,
            data,
            smtp: smtpCredentials,
          });
        } catch (e) {
          logger.error('[prospectEmail] envoi confirmation prospect échoué', e.message || e, e.stack);
        }
      } else {
        logger.info(`[prospectConfirmEmail] skipped for bot-created prospects/${prospectId}`);
      }
    }

    let wahaKey = '';
    try {
      wahaKey = wahaApiKey.value();
    } catch (_) {
      /* WhatsApp optionnel si secret absent */
    }
    if (notifyPlan.sendTeamWhatsApp) {
      try {
        await sendProspectCreatedWhatsApp({
          prospectId,
          data,
          wahaBaseUrl: WAHA_SEND_BASE_URL,
          wahaApiKey: wahaKey,
        });
      } catch (e) {
        logger.error('[prospectWhatsApp] envoi échoué (prospect créé quand même)', e.message || e, e.stack);
      }
    }
  }
);

/**
 * WhatsApp équipe à chaque création de document dans `receipts` (calendrier / formulaire).
 * N’altère pas les emails check-in / SMTP.
 */
exports.onReceiptCreatedSendWhatsApp = onDocumentCreated(
  {
    document: 'receipts/{receiptId}',
    database: DB_ID,
    region: REGION,
    secrets: [wahaApiKey],
  },
  async (event) => {
    const receiptDocId = event.params?.receiptId;
    const snap = event.data;
    if (!snap) {
      logger.warn('[receiptWhatsApp] événement sans données');
      return;
    }
    const data = snap.data() || {};
    logger.info(`[receiptWhatsApp] déclenché receipts/${receiptDocId || '?'}`);

    let wahaKey = '';
    try {
      wahaKey = wahaApiKey.value();
    } catch (e) {
      logger.error('[receiptWhatsApp] lecture secret WAHA impossible', e.message || e);
      return;
    }
    if (!wahaKey || !String(wahaKey).trim()) {
      logger.warn('[receiptWhatsApp] WAHA_API_KEY vide — WhatsApp non envoyé');
      return;
    }

    try {
      await sendReceiptCreatedWhatsApp({
        receiptDocId,
        data,
        wahaBaseUrl: WAHA_SEND_BASE_URL,
        wahaApiKey: wahaKey,
      });
    } catch (e) {
      logger.error('[receiptWhatsApp] envoi échoué', e.message || e, e.stack);
    }
  }
);

/**
 * WhatsApp équipe quand un rapport contrôle devient « alerte » (orange planning) :
 * ANOMALIE ou EFFECTUÉ avec meriteAlerteControle — transition faux → vrai uniquement.
 */
exports.onCleaningAnomalieSendWhatsApp = onDocumentWritten(
  {
    document: 'cleaning_reports/{reportId}',
    database: DB_ID,
    region: REGION,
    secrets: [wahaApiKey],
  },
  async (event) => {
    const reportId = event.params?.reportId;
    const afterSnap = event.data?.after;
    if (!afterSnap || !afterSnap.exists) {
      return;
    }
    const data = afterSnap.data() || {};
    const beforeData = event.data?.before?.exists ? event.data.before.data() : undefined;

    logger.info(
      `[cleaningWhatsApp] écriture cleaning_reports/${reportId || '?'} status=${data.status || '—'}`
    );

    let wahaKey = '';
    try {
      wahaKey = wahaApiKey.value();
    } catch (e) {
      logger.error('[cleaningWhatsApp] lecture secret WAHA impossible', e.message || e);
      return;
    }
    if (!wahaKey || !String(wahaKey).trim()) {
      logger.warn('[cleaningWhatsApp] WAHA_API_KEY vide — WhatsApp non envoyé');
      return;
    }

    try {
      const result = await sendCleaningAnomalieWhatsApp({
        reportId,
        data,
        beforeData,
        wahaBaseUrl: WAHA_SEND_BASE_URL,
        wahaApiKey: wahaKey,
      });
      logger.info(`[cleaningWhatsApp] terminé cleaning_reports/${reportId}`, {
        ok: result.ok,
        skipped: result.skipped || false,
        reason: result.reason || null,
      });
    } catch (e) {
      logger.error('[cleaningWhatsApp] envoi échoué', e.message || e, e.stack);
    }
  }
);

/**
 * E-mail à cyamepi + yamehome.yaounde à chaque nouveau check-in validé sur un reçu.
 */
exports.onReceiptCheckInSendEmail = onDocumentUpdated(
  {
    document: 'receipts/{receiptId}',
    database: DB_ID,
    region: REGION,
    secrets: [prospectSmtpPass],
  },
  async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!before || !after) return;

    const added = detectNewCheckIns(before.checkInsBySegmentId, after.checkInsBySegmentId);
    if (!added.length) return;

    let pass;
    try {
      pass = prospectSmtpPass.value();
    } catch (e) {
      logger.error('[checkInEmail] lecture secret SMTP impossible', e.message || e);
      return;
    }
    if (!pass || !String(pass).trim()) {
      logger.warn('[checkInEmail] PROSPECT_SMTP_APP_PASSWORD vide — email non envoyé');
      return;
    }

    const smtpCredentials = {
      user: String(PROSPECT_SMTP_FROM_EMAIL).trim().toLowerCase(),
      pass: String(pass).trim().replace(/\s/g, ''),
    };
    const receiptDocId = event.params.receiptId;

    for (const { segmentId, record } of added) {
      try {
        await sendCheckInValidatedEmail({
          smtp: smtpCredentials,
          receiptDocId,
          receipt: after,
          segmentId,
          checkIn: record,
        });
      } catch (e) {
        logger.error(
          `[checkInEmail] envoi échoué receipts/${receiptDocId} segment=${segmentId}`,
          e.message || e,
          e.stack
        );
      }
    }
  }
);

/**
 * Lit SMTP + WAHA pour notifs tickets. Email et WhatsApp sont indépendants
 * (un secret manquant ne bloque plus l’autre canal).
 */
async function loadTicketNotifyChannels() {
  let smtpPass = '';
  try {
    smtpPass = String(prospectSmtpPass.value() || '')
      .trim()
      .replace(/\s/g, '');
  } catch (e) {
    logger.error('[ticketNotify] lecture secret SMTP impossible', e.message || e);
  }

  let wahaKey = '';
  try {
    wahaKey = String(wahaApiKey.value() || '').trim();
  } catch (e) {
    logger.warn('[ticketNotify] lecture secret WAHA impossible', e.message || e);
  }

  return {
    smtp: smtpPass
      ? { user: PROSPECT_SMTP_FROM_EMAIL, pass: smtpPass }
      : null,
    wahaKey,
  };
}

/**
 * À la création d’un ticket : email à l’assigné (+ WhatsApp si notifyPhone sur authorized_emails).
 */
exports.onTicketCreatedNotify = onDocumentCreated(
  {
    document: 'tickets/{ticketId}',
    database: DB_ID,
    region: REGION,
    secrets: [prospectSmtpPass, wahaApiKey],
  },
  async (event) => {
    const ticketId = event.params?.ticketId;
    const snap = event.data;
    if (!snap) {
      logger.warn('[ticketNotify] événement sans données');
      return;
    }
    const data = snap.data() || {};
    logger.info(
      `[ticketNotify] création tickets/${ticketId} → ${data.assigneeEmail || '?'}`
    );

    const { smtp, wahaKey } = await loadTicketNotifyChannels();
    if (!smtp && !wahaKey) {
      logger.warn('[ticketNotify] SMTP et WAHA absents — notif non envoyée');
      return;
    }

    try {
      const result = await notifyTicketAssignee({
        db,
        ticketId,
        data,
        smtp,
        wahaBaseUrl: WAHA_SEND_BASE_URL,
        wahaApiKey: wahaKey,
        reason: 'created',
      });
      logger.info(`[ticketNotify] création terminée tickets/${ticketId}`, result);
    } catch (e) {
      logger.error('[ticketNotify] échec création', e.message || e, e.stack);
    }
  }
);

/**
 * Réassignation : même canaux quand assigneeEmail change (nouveau destinataire).
 */
exports.onTicketReassignedNotify = onDocumentUpdated(
  {
    document: 'tickets/{ticketId}',
    database: DB_ID,
    region: REGION,
    secrets: [prospectSmtpPass, wahaApiKey],
  },
  async (event) => {
    const ticketId = event.params?.ticketId;
    const before = event.data?.before?.data?.() || {};
    const after = event.data?.after?.data?.() || {};
    const prev = String(before.assigneeEmail || '')
      .toLowerCase()
      .trim();
    const next = String(after.assigneeEmail || '')
      .toLowerCase()
      .trim();

    if (!next || prev === next) {
      return;
    }

    logger.info(
      `[ticketNotify] réassignation tickets/${ticketId} ${prev || '—'} → ${next}`
    );

    const { smtp, wahaKey } = await loadTicketNotifyChannels();
    if (!smtp && !wahaKey) {
      logger.warn('[ticketNotify] SMTP et WAHA absents — notif réassignation non envoyée');
      return;
    }

    try {
      const result = await notifyTicketAssignee({
        db,
        ticketId,
        data: after,
        smtp,
        wahaBaseUrl: WAHA_SEND_BASE_URL,
        wahaApiKey: wahaKey,
        reason: 'reassigned',
      });
      logger.info(`[ticketNotify] réassignation terminée tickets/${ticketId}`, result);
    } catch (e) {
      logger.error('[ticketNotify] échec réassignation', e.message || e, e.stack);
    }
  }
);

/**
 * Nouveau commentaire (update|close) : email + WhatsApp au créateur et à l’assigné,
 * sauf l’auteur du commentaire.
 */
exports.onTicketCommentCreatedNotify = onDocumentCreated(
  {
    document: 'tickets/{ticketId}/comments/{commentId}',
    database: DB_ID,
    region: REGION,
    secrets: [prospectSmtpPass, wahaApiKey],
  },
  async (event) => {
    const ticketId = event.params?.ticketId;
    const commentId = event.params?.commentId;
    const snap = event.data;
    if (!snap) {
      logger.warn('[ticketNotify] commentaire sans données');
      return;
    }
    const commentData = snap.data() || {};
    const kind = String(commentData.kind || 'update').toLowerCase();
    logger.info(
      `[ticketNotify] commentaire tickets/${ticketId}/comments/${commentId} kind=${kind} by=${commentData.authorEmail || '?'}`
    );

    const { smtp, wahaKey } = await loadTicketNotifyChannels();
    if (!smtp && !wahaKey) {
      logger.warn('[ticketNotify] SMTP et WAHA absents — notif commentaire non envoyée');
      return;
    }

    let ticketData = {};
    try {
      const ticketSnap = await db.collection('tickets').doc(String(ticketId)).get();
      if (!ticketSnap.exists) {
        logger.warn(`[ticketNotify] ticket parent introuvable tickets/${ticketId}`);
        return;
      }
      ticketData = ticketSnap.data() || {};
    } catch (e) {
      logger.error('[ticketNotify] lecture ticket parent échouée', e.message || e);
      return;
    }

    try {
      const result = await notifyTicketComment({
        db,
        ticketId,
        commentId,
        commentData,
        ticketData,
        smtp,
        wahaBaseUrl: WAHA_SEND_BASE_URL,
        wahaApiKey: wahaKey,
      });
      logger.info(
        `[ticketNotify] commentaire terminé tickets/${ticketId}/comments/${commentId}`,
        result
      );
    } catch (e) {
      logger.error('[ticketNotify] échec commentaire', e.message || e, e.stack);
    }
  }
);

const ARCHIVE_LOOKBACK_DAYS = 14;

exports.archivePastReservations = onSchedule(
  {
    schedule: '0 2 * * *',   // chaque nuit à 02:00
    timeZone: 'Africa/Douala',
    region: REGION,
  },
  async () => {
    const today = new Date().toISOString().split('T')[0];

    logger.info(`[archive] Démarrage — date de référence : ${today}`);

    // Les reçus archivés restent VALIDE dans `receipts` : sans borne basse, chaque nuit relit tout l'historique
    // (+ une requête public_calendar par reçu). Fenêtre glissante = rattrapage de quelques jours seulement.
    const lookbackDate = new Date(Date.now() - ARCHIVE_LOOKBACK_DAYS * 24 * 60 * 60 * 1000)
      .toISOString()
      .split('T')[0];
    const snapshot = await db
      .collection('receipts')
      .where('status', '==', 'VALIDE')
      .where('endDate', '>=', lookbackDate)
      .where('endDate', '<', today)
      .get();

    if (snapshot.empty) {
      logger.info('[archive] Aucune réservation à archiver.');
      return;
    }

    const BATCH_SIZE = 400;
    let batch = db.batch();
    let ops = 0;
    let archived = 0;

    for (const snap of snapshot.docs) {
      const data = snap.data();

      batch.set(db.collection('archives').doc(snap.id), {
        ...data,
        archivedAt: new Date().toISOString(),
      });
      ops++;

      if (data.receiptId) {
        const calSnap = await db
          .collection('public_calendar')
          .where('ref_id', '==', data.receiptId)
          .where('type', '==', 'reservation')
          .get();
        for (const docRef of calSnap.docs) {
          batch.delete(docRef.ref);
          ops++;
        }
      }

      archived++;

      if (ops >= BATCH_SIZE) {
        await batch.commit();
        batch = db.batch();
        ops = 0;
      }
    }

    if (ops > 0) await batch.commit();

    logger.info(`[archive] Terminé — ${archived} réservation(s) archivée(s).`);
  }
);
