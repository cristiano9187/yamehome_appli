'use strict';

/**
 * Notification ticket interne (création + réassignation).
 * 1) Email → assigneeEmail (toujours si SMTP dispo)
 * 2) WhatsApp WAHA → notifyPhone sur authorized_emails si présent
 */

const nodemailer = require('nodemailer');
const { logger } = require('firebase-functions');
const { phoneToWahaChatId, sendWahaText } = require('./wahaClient');

const SMTP_FROM = 'yamehome.yaounde@gmail.com';

function escapeHtml(s) {
  if (s == null || s === '') return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * @param {import('firebase-admin/firestore').Firestore} db
 * @param {string} email
 */
async function resolveNotifyPhone(db, email) {
  const id = String(email || '').toLowerCase().trim();
  if (!id) return null;
  try {
    const snap = await db.collection('authorized_emails').doc(id).get();
    if (!snap.exists) {
      logger.info(`[ticketNotify] authorized_emails/${id} introuvable`);
      return null;
    }
    const phone = String(snap.data()?.notifyPhone || '').trim();
    if (!phone) return null;
    const chatId = phoneToWahaChatId(phone);
    if (!chatId) {
      logger.warn(`[ticketNotify] notifyPhone illisible pour ${id}`);
      return null;
    }
    return phone;
  } catch (e) {
    logger.warn('[ticketNotify] lecture notifyPhone', id, e.message);
    return null;
  }
}

/**
 * @param {{ title: string, description?: string, createdByName?: string, createdByEmail?: string, dueDate?: string|null, site?: string|null, ticketId: string }} ticket
 * @param {{ user: string, pass: string }} smtp
 * @param {string} toEmail
 * @param {'created'|'reassigned'} reason
 */
async function sendTicketAssignedEmail(ticket, smtp, toEmail, reason = 'created') {
  const authUser = String(smtp.user).trim().toLowerCase();
  const authPass = String(smtp.pass).trim().replace(/\s/g, '');
  const to = String(toEmail).trim().toLowerCase();
  if (!to || !authPass) throw new Error('smtp_or_to_missing');

  const title = ticket.title || 'Ticket YameHome';
  const isReassign = reason === 'reassigned';
  const subject = isReassign
    ? `[YameHome] Ticket réassigné : ${title}`
    : `[YameHome] Nouveau ticket : ${title}`;
  const creator = ticket.createdByName || ticket.createdByEmail || '—';
  const description = ticket.description || '—';
  const due = ticket.dueDate || '—';
  const site = ticket.site || '—';
  const intro = isReassign
    ? 'Un ticket YameHome vient de t’être réassigné.'
    : 'Nouveau ticket YameHome assigné à toi.';
  const introHtml = isReassign
    ? 'Un ticket vient de t’être <strong>réassigné</strong>. Ouvre l’app → <strong>Tickets</strong> → <strong>À faire</strong>.'
    : 'Un ticket t’a été assigné. Ouvre l’app → <strong>Tickets</strong> → <strong>À faire</strong>.';

  const text = [
    intro,
    '',
    `Titre : ${title}`,
    `Créé par : ${creator}`,
    `Échéance : ${due}`,
    `Site : ${site}`,
    '',
    'Description :',
    description,
    '',
    'Ouvre l’app YameHome → menu Tickets → À faire.',
  ].join('\n');

  const html = `<!DOCTYPE html><html><body style="font-family:system-ui,sans-serif;background:#f5f5f4;padding:24px;">
  <table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#fff;border-radius:16px;border:1px solid #e7e5e4;">
    <tr><td style="padding:20px 24px;background:#4f46e5;color:#fff;border-radius:16px 16px 0 0;">
      <p style="margin:0;font-size:11px;letter-spacing:0.08em;text-transform:uppercase;opacity:0.85;">YameHome · Tickets</p>
      <h1 style="margin:8px 0 0;font-size:18px;">${escapeHtml(title)}</h1>
    </td></tr>
    <tr><td style="padding:20px 24px;font-size:14px;color:#0f172a;line-height:1.5;">
      <p style="margin:0 0 12px;">${introHtml}</p>
      <p style="margin:0 0 6px;"><strong>Créé par</strong> : ${escapeHtml(creator)}</p>
      <p style="margin:0 0 6px;"><strong>Échéance</strong> : ${escapeHtml(due)}</p>
      <p style="margin:0 0 12px;"><strong>Site</strong> : ${escapeHtml(site)}</p>
      <p style="margin:0 0 4px;font-size:11px;text-transform:uppercase;color:#64748b;letter-spacing:0.06em;">Description</p>
      <p style="margin:0;white-space:pre-wrap;">${escapeHtml(description)}</p>
      <p style="margin:22px 0 0;padding-top:16px;border-top:1px solid #e7e5e4;font-size:11px;color:#94a3b8;">Email automatique — ne pas répondre.</p>
    </td></tr>
  </table>
</body></html>`;

  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user: authUser, pass: authPass },
  });

  await transporter.sendMail({
    from: `"YameHome Tickets" <${SMTP_FROM}>`,
    to,
    subject,
    text,
    html,
  });

  logger.info(`[ticketNotify] email envoyé → ${to} ticket=${ticket.ticketId} reason=${reason}`);
}

/**
 * @param {string} wahaBaseUrl
 * @param {string} wahaApiKey
 * @param {string} phone
 * @param {string} text
 */
async function sendTicketWhatsApp(wahaBaseUrl, wahaApiKey, phone, text) {
  return sendWahaText(wahaBaseUrl, wahaApiKey, phone, text, 'ticketNotify');
}

/**
 * @param {object} opts
 * @param {import('firebase-admin/firestore').Firestore} opts.db
 * @param {string} opts.ticketId
 * @param {object} opts.data — document ticket
 * @param {{ user: string, pass: string }|null} [opts.smtp]
 * @param {string} [opts.wahaBaseUrl]
 * @param {string} [opts.wahaApiKey]
 * @param {'created'|'reassigned'} [opts.reason]
 */
async function notifyTicketAssignee(opts) {
  const {
    db,
    ticketId,
    data,
    smtp,
    wahaBaseUrl,
    wahaApiKey,
    reason = 'created',
  } = opts;
  const toEmail = String(data.assigneeEmail || '').toLowerCase().trim();
  if (!toEmail) {
    logger.warn('[ticketNotify] pas d’assigneeEmail', ticketId);
    return { email: false, whatsapp: false, reason: 'no_assignee' };
  }

  const ticket = {
    ticketId,
    title: String(data.title || ''),
    description: String(data.description || ''),
    createdByName: String(data.createdByName || ''),
    createdByEmail: String(data.createdByEmail || ''),
    dueDate: data.dueDate || null,
    site: data.site || null,
  };

  let emailOk = false;
  if (smtp && smtp.pass) {
    try {
      await sendTicketAssignedEmail(ticket, smtp, toEmail, reason);
      emailOk = true;
    } catch (e) {
      logger.error('[ticketNotify] email échoué', e.message || e);
    }
  } else {
    logger.warn(`[ticketNotify] SMTP absent — email non envoyé ticket=${ticketId}`);
  }

  const phone = await resolveNotifyPhone(db, toEmail);
  if (!phone) {
    logger.info(`[ticketNotify] pas de notifyPhone pour ${toEmail} — email seul`);
    return { email: emailOk, whatsapp: false, reason: 'no_notify_phone', toEmail };
  }

  if (!wahaBaseUrl || !String(wahaApiKey || '').trim()) {
    logger.warn(
      `[ticketNotify] WAHA non configuré — WhatsApp non envoyé ticket=${ticketId} → ${toEmail}`
    );
    return { email: emailOk, whatsapp: false, reason: 'waha_not_configured', toEmail, phone };
  }

  const isReassign = reason === 'reassigned';
  const desc = String(ticket.description || '').trim();
  const descPreview = desc.length > 280 ? `${desc.slice(0, 277)}…` : desc;

  const waText = [
    isReassign ? `🎫 *YameHome — ticket réassigné*` : `🎫 *YameHome — nouveau ticket*`,
    ``,
    `*${ticket.title || 'Ticket'}*`,
    ticket.dueDate ? `Échéance : ${ticket.dueDate}` : null,
    ticket.site ? `Site : ${ticket.site}` : null,
    descPreview ? `` : null,
    descPreview || null,
    ``,
    `Ouvre l’app → Tickets → À faire.`,
  ]
    .filter((l) => l != null)
    .join('\n');

  try {
    const waResult = await sendTicketWhatsApp(wahaBaseUrl, wahaApiKey, phone, waText);
    if (!waResult || !waResult.ok) {
      logger.warn(
        `[ticketNotify] WhatsApp non envoyé ticket=${ticketId} → ${toEmail}`,
        waResult?.reason || 'unknown',
        waResult?.chatId || ''
      );
      return {
        email: emailOk,
        whatsapp: false,
        reason: waResult?.reason || 'waha_failed',
        toEmail,
        phone,
      };
    }
    return { email: emailOk, whatsapp: true, toEmail, phone, chatId: waResult.chatId };
  } catch (e) {
    logger.error('[ticketNotify] WhatsApp échoué', e.message || e);
    return { email: emailOk, whatsapp: false, reason: 'waha_exception', toEmail, phone };
  }
}

module.exports = {
  notifyTicketAssignee,
  sendTicketAssignedEmail,
  sendTicketWhatsApp,
  phoneToWahaChatId,
  resolveNotifyPhone,
};
