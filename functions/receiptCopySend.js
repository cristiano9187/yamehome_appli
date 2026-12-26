'use strict';

/**
 * Envoi manuel d’une copie de reçu au client (PDF).
 * Destinations : uniquement le téléphone / e-mail enregistrés sur le reçu.
 * Aucun numéro de substitution (pas le WhatsApp équipe).
 */

const nodemailer = require('nodemailer');
const { logger } = require('firebase-functions');
const { phoneToWahaChatId, sendWahaFile } = require('./wahaClient');

const SMTP_FROM_EMAIL = 'yamehome.yaounde@gmail.com';
const MAX_PDF_BYTES = 6 * 1024 * 1024;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function trimStr(value) {
  return String(value == null ? '' : value).trim();
}

function isValidEmail(email) {
  return EMAIL_RE.test(trimStr(email));
}

function decodePdfBase64(raw) {
  let s = trimStr(raw);
  if (!s) return { ok: false, reason: 'pdf_missing' };
  const comma = s.indexOf(',');
  if (s.startsWith('data:') && comma !== -1) s = s.slice(comma + 1);
  s = s.replace(/\s/g, '');
  let buf;
  try {
    buf = Buffer.from(s, 'base64');
  } catch {
    return { ok: false, reason: 'pdf_invalid' };
  }
  if (!buf.length) return { ok: false, reason: 'pdf_invalid' };
  if (buf.length > MAX_PDF_BYTES) return { ok: false, reason: 'pdf_too_large' };
  if (buf.slice(0, 4).toString('utf8') !== '%PDF') return { ok: false, reason: 'pdf_invalid' };
  return { ok: true, buffer: buf, base64: buf.toString('base64') };
}

/**
 * Résout les destinations à partir des champs enregistrés sur le reçu.
 * N’accepte jamais un numéro / e-mail fourni par l’appelant.
 *
 * @param {Record<string, unknown>} data
 */
function resolveReceiptCopyDestinations(data) {
  const phone = trimStr(data && data.phone);
  const emailRaw = trimStr(data && data.email);
  const email = emailRaw && isValidEmail(emailRaw) ? emailRaw : '';
  const emailInvalid = Boolean(emailRaw) && !email;
  const chatId = phone ? phoneToWahaChatId(phone) : null;
  const phoneUsable = Boolean(phone && chatId);

  return {
    phone,
    email,
    emailRaw,
    emailInvalid,
    chatId,
    missingPhone: !phone,
    unusablePhone: Boolean(phone) && !phoneUsable,
    phoneUsable,
    missingEmail: !emailRaw,
    sendWhatsApp: phoneUsable,
    sendEmail: Boolean(email),
  };
}

function clientDisplayName(data) {
  const name = `${trimStr(data && data.firstName)} ${trimStr(data && data.lastName)}`.trim();
  return name || 'Client';
}

function buildReceiptCopyWhatsAppCaption(data) {
  const receiptId = trimStr(data && data.receiptId) || '—';
  const apartment = trimStr(data && data.apartmentName) || '—';
  const startDate = trimStr(data && data.startDate) || '—';
  const endDate = trimStr(data && data.endDate) || '—';
  return [
    `YameHome — copie de votre reçu n° ${receiptId}`,
    `${apartment}`,
    `${startDate} → ${endDate}`,
  ].join('\n');
}

function parseReceiptCreatedAt(value) {
  if (value && typeof value.toDate === 'function') {
    const fromTs = value.toDate();
    if (fromTs instanceof Date && !Number.isNaN(fromTs.getTime())) return fromTs;
  }
  if (value && typeof value === 'object' && Number.isFinite(value.seconds)) {
    return new Date(value.seconds * 1000);
  }
  const parsed = new Date(value || Date.now());
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

/** Same sanitizer as `buildReceiptFileName` in src/utils/receiptCalculations.ts */
function cleanReceiptFileNamePart(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9_]/g, '');
}

function receiptFileNameDateParts(date) {
  const pad2 = (n) => String(n).padStart(2, '0');
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Douala',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const get = (type) => (parts.find((p) => p.type === type) || {}).value;
    const year = get('year');
    const month = get('month');
    const day = get('day');
    const hour = get('hour');
    const minute = get('minute');
    if (year && month && day && hour && minute) {
      return {
        dateStr: `${year}-${month}-${day}`,
        timeStr: `${hour}h${minute}`,
      };
    }
  } catch {
    /* fall through */
  }
  const cameroon = new Date(date.getTime() + 60 * 60 * 1000);
  return {
    dateStr: `${cameroon.getUTCFullYear()}-${pad2(cameroon.getUTCMonth() + 1)}-${pad2(cameroon.getUTCDate())}`,
    timeStr: `${pad2(cameroon.getUTCHours())}h${pad2(cameroon.getUTCMinutes())}`,
  };
}

/**
 * Same pattern as staff PDF export (`buildReceiptFileName`):
 * reçu_{client}_{apartment10}_{YYYY-MM-DD}_{HH}h{MM}.pdf
 */
function buildReceiptCopyFileName(data) {
  const createdAt = parseReceiptCreatedAt(data && data.createdAt);
  const { dateStr, timeStr } = receiptFileNameDateParts(createdAt);
  const clientName = cleanReceiptFileNamePart(`${trimStr(data && data.firstName)} ${trimStr(data && data.lastName)}`);
  const apartmentShort = cleanReceiptFileNamePart(trimStr(data && data.apartmentName).substring(0, 10));
  return `reçu_${clientName}_${apartmentShort}_${dateStr}_${timeStr}.pdf`;
}

/**
 * @param {object} opts
 * @param {{ user: string, pass: string }} opts.smtp
 * @param {string} opts.to
 * @param {Record<string, unknown>} opts.data
 * @param {Buffer} opts.pdfBuffer
 * @param {string} opts.filename
 */
async function sendReceiptCopyEmail(opts) {
  const smtp = opts && opts.smtp;
  const to = trimStr(opts && opts.to);
  const data = (opts && opts.data) || {};
  const pdfBuffer = opts && opts.pdfBuffer;
  const filename = trimStr(opts && opts.filename) || 'recu.pdf';
  const authUser = trimStr(smtp && smtp.user).toLowerCase();
  const authPass = trimStr(smtp && smtp.pass).replace(/\s/g, '');
  if (!to || !authUser || !authPass || !pdfBuffer) {
    return { ok: false, reason: 'smtp_or_to_missing' };
  }

  const receiptId = trimStr(data.receiptId) || '—';
  const client = clientDisplayName(data);
  const apartment = trimStr(data.apartmentName) || '—';
  const startDate = trimStr(data.startDate) || '—';
  const endDate = trimStr(data.endDate) || '—';
  const subject = `[YameHome] Copie de votre reçu n° ${receiptId}`;
  const text = [
    `Bonjour ${client},`,
    '',
    `Veuillez trouver ci-joint la copie de votre reçu YameHome n° ${receiptId}.`,
    `Logement : ${apartment}`,
    `Séjour : ${startDate} → ${endDate}`,
    '',
    'YameHome',
    'WhatsApp : +237 657 507 671',
    'E-mail : yamehome.yaounde@gmail.com',
  ].join('\n');

  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user: authUser, pass: authPass },
  });

  await transporter.sendMail({
    from: `"YameHome" <${authUser}>`,
    to,
    subject,
    text,
    attachments: [
      {
        filename,
        content: pdfBuffer,
        contentType: 'application/pdf',
      },
    ],
  });

  logger.info(`[receiptCopy] e-mail envoyé → ${to} reçu ${receiptId}`);
  return { ok: true };
}

/**
 * @param {object} opts
 * @param {Record<string, unknown>} opts.data
 * @param {string} opts.pdfBase64
 * @param {string} [opts.wahaBaseUrl]
 * @param {string} [opts.wahaApiKey]
 * @param {{ user: string, pass: string }|null} [opts.smtp]
 * @param {boolean} [opts.dryRun]
 */
async function sendReceiptCopyToClient(opts) {
  const data = (opts && opts.data) || {};
  const dest = resolveReceiptCopyDestinations(data);
  const pdf = decodePdfBase64(opts && opts.pdfBase64);
  if (!pdf.ok) {
    return {
      ok: false,
      reason: pdf.reason,
      destinations: dest,
      whatsapp: { attempted: false, sent: false, skipped: true, reason: pdf.reason },
      email: { attempted: false, sent: false, skipped: true, reason: pdf.reason },
    };
  }

  if (!dest.sendWhatsApp && !dest.sendEmail) {
    const reason = dest.missingPhone
      ? dest.emailInvalid
        ? 'missing_phone_and_invalid_email'
        : 'missing_phone_and_email'
      : dest.unusablePhone
        ? dest.emailInvalid || dest.missingEmail
          ? 'unusable_phone_and_no_email'
          : 'unusable_phone'
        : dest.emailInvalid
          ? 'invalid_email'
          : 'no_destination';
    return {
      ok: false,
      reason,
      destinations: dest,
      whatsapp: {
        attempted: false,
        sent: false,
        skipped: true,
        reason: dest.missingPhone ? 'missing_phone' : dest.unusablePhone ? 'unusable_phone' : 'skipped',
        phone: dest.phone || null,
      },
      email: {
        attempted: false,
        sent: false,
        skipped: true,
        reason: dest.missingEmail ? 'missing_email' : dest.emailInvalid ? 'invalid_email' : 'skipped',
        email: dest.emailRaw || null,
      },
    };
  }

  const filename = buildReceiptCopyFileName(data);
  const caption = buildReceiptCopyWhatsAppCaption(data);
  const dryRun = Boolean(opts && opts.dryRun);

  const whatsapp = {
    attempted: false,
    sent: false,
    skipped: !dest.sendWhatsApp,
    reason: dest.sendWhatsApp ? null : dest.missingPhone ? 'missing_phone' : 'unusable_phone',
    phone: dest.phone || null,
  };
  const email = {
    attempted: false,
    sent: false,
    skipped: !dest.sendEmail,
    reason: dest.sendEmail ? null : dest.emailInvalid ? 'invalid_email' : 'missing_email',
    email: dest.email || dest.emailRaw || null,
  };

  if (dest.sendWhatsApp) {
    whatsapp.attempted = true;
    if (dryRun) {
      whatsapp.sent = true;
      whatsapp.reason = 'dry_run';
    } else {
      const wahaKey = trimStr(opts && opts.wahaApiKey);
      const wahaBaseUrl = trimStr(opts && opts.wahaBaseUrl);
      if (!wahaKey || !wahaBaseUrl) {
        whatsapp.sent = false;
        whatsapp.reason = 'waha_not_configured';
      } else {
        const result = await sendWahaFile(
          wahaBaseUrl,
          wahaKey,
          dest.phone,
          {
            dataBase64: pdf.base64,
            filename,
            mimetype: 'application/pdf',
            caption,
          },
          'receiptCopy'
        );
        whatsapp.sent = Boolean(result.ok);
        whatsapp.reason = result.ok ? null : result.reason || 'waha_failed';
        whatsapp.chatId = result.chatId || dest.chatId;
      }
    }
  }

  if (dest.sendEmail) {
    email.attempted = true;
    if (dryRun) {
      email.sent = true;
      email.reason = 'dry_run';
    } else {
      try {
        const mailResult = await sendReceiptCopyEmail({
          smtp: opts && opts.smtp,
          to: dest.email,
          data,
          pdfBuffer: pdf.buffer,
          filename,
        });
        email.sent = Boolean(mailResult.ok);
        email.reason = mailResult.ok ? null : mailResult.reason || 'email_failed';
      } catch (e) {
        logger.error('[receiptCopy] e-mail échoué', e && e.message ? e.message : e);
        email.sent = false;
        email.reason = 'email_failed';
      }
    }
  }

  const anySent = whatsapp.sent || email.sent;
  return {
    ok: anySent,
    reason: anySent ? null : 'send_failed',
    destinations: dest,
    whatsapp,
    email,
    filename,
    dryRun,
  };
}

module.exports = {
  resolveReceiptCopyDestinations,
  decodePdfBase64,
  sendReceiptCopyToClient,
  sendReceiptCopyEmail,
  buildReceiptCopyWhatsAppCaption,
  buildReceiptCopyFileName,
  isValidEmail,
  SMTP_FROM_EMAIL,
  MAX_PDF_BYTES,
};
