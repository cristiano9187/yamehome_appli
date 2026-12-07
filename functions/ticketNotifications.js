'use strict';

/**
 * Notification ticket interne (création + réassignation + commentaires).
 * 1) Email → destinataire (toujours si SMTP dispo)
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

/**
 * Email notif commentaire / clôture ticket.
 * @param {object} opts
 * @param {{ title: string, ticketId: string, site?: string|null }} opts.ticket
 * @param {{ body: string, kind: string, authorName?: string, authorEmail?: string, attachmentUrl?: string|null }} opts.comment
 * @param {{ user: string, pass: string }} opts.smtp
 * @param {string} opts.toEmail
 */
async function sendTicketCommentEmail({ ticket, comment, smtp, toEmail }) {
  const authUser = String(smtp.user).trim().toLowerCase();
  const authPass = String(smtp.pass).trim().replace(/\s/g, '');
  const to = String(toEmail).trim().toLowerCase();
  if (!to || !authPass) throw new Error('smtp_or_to_missing');

  const title = ticket.title || 'Ticket YameHome';
  const isClose = String(comment.kind || '') === 'close';
  const author = comment.authorName || comment.authorEmail || '—';
  const body = comment.body || '—';
  const site = ticket.site || '—';
  const subject = isClose
    ? `[YameHome] Ticket clôturé : ${title}`
    : `[YameHome] Nouveau commentaire : ${title}`;
  const intro = isClose
    ? 'Un ticket YameHome vient d’être clôturé avec un commentaire.'
    : 'Nouveau commentaire sur un ticket YameHome.';
  const introHtml = isClose
    ? 'Un ticket vient d’être <strong>clôturé</strong>. Ouvre l’app → <strong>Tickets</strong>.'
    : 'Nouveau <strong>commentaire</strong> sur un ticket. Ouvre l’app → <strong>Tickets</strong>.';
  const kindLabel = isClose ? 'Clôture' : 'Update';

  const text = [
    intro,
    '',
    `Titre : ${title}`,
    `Type : ${kindLabel}`,
    `Auteur : ${author}`,
    `Site : ${site}`,
    '',
    'Commentaire :',
    body,
    comment.attachmentUrl ? `\nPièce jointe : ${comment.attachmentUrl}` : null,
    '',
    'Ouvre l’app YameHome → menu Tickets.',
  ]
    .filter((l) => l != null)
    .join('\n');

  const html = `<!DOCTYPE html><html><body style="font-family:system-ui,sans-serif;background:#f5f5f4;padding:24px;">
  <table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#fff;border-radius:16px;border:1px solid #e7e5e4;">
    <tr><td style="padding:20px 24px;background:#4f46e5;color:#fff;border-radius:16px 16px 0 0;">
      <p style="margin:0;font-size:11px;letter-spacing:0.08em;text-transform:uppercase;opacity:0.85;">YameHome · Tickets · ${escapeHtml(kindLabel)}</p>
      <h1 style="margin:8px 0 0;font-size:18px;">${escapeHtml(title)}</h1>
    </td></tr>
    <tr><td style="padding:20px 24px;font-size:14px;color:#0f172a;line-height:1.5;">
      <p style="margin:0 0 12px;">${introHtml}</p>
      <p style="margin:0 0 6px;"><strong>Auteur</strong> : ${escapeHtml(author)}</p>
      <p style="margin:0 0 12px;"><strong>Site</strong> : ${escapeHtml(site)}</p>
      <p style="margin:0 0 4px;font-size:11px;text-transform:uppercase;color:#64748b;letter-spacing:0.06em;">Commentaire</p>
      <p style="margin:0;white-space:pre-wrap;">${escapeHtml(body)}</p>
      ${
        comment.attachmentUrl
          ? `<p style="margin:12px 0 0;"><a href="${escapeHtml(comment.attachmentUrl)}">Voir la pièce jointe</a></p>`
          : ''
      }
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

  logger.info(
    `[ticketNotify] email commentaire → ${to} ticket=${ticket.ticketId} kind=${comment.kind || 'update'}`
  );
}

/**
 * Destinataires commentaire : créateur + assigné, hors auteur du commentaire.
 * @param {object} ticketData
 * @param {string} authorEmail
 * @returns {string[]}
 */
function resolveCommentRecipients(ticketData, authorEmail) {
  const author = String(authorEmail || '')
    .toLowerCase()
    .trim();
  const emails = [
    String(ticketData.createdByEmail || '')
      .toLowerCase()
      .trim(),
    String(ticketData.assigneeEmail || '')
      .toLowerCase()
      .trim(),
  ].filter(Boolean);

  const unique = [...new Set(emails)];
  return unique.filter((e) => e !== author);
}

/**
 * Notifie créateur + assigné d’un nouveau commentaire (kind update|close).
 * Canaux email / WhatsApp indépendants (même pattern que création / réassignation).
 *
 * @param {object} opts
 * @param {import('firebase-admin/firestore').Firestore} opts.db
 * @param {string} opts.ticketId
 * @param {string} opts.commentId
 * @param {object} opts.commentData
 * @param {object} opts.ticketData
 * @param {{ user: string, pass: string }|null} [opts.smtp]
 * @param {string} [opts.wahaBaseUrl]
 * @param {string} [opts.wahaApiKey]
 */
async function notifyTicketComment(opts) {
  const {
    db,
    ticketId,
    commentId,
    commentData,
    ticketData,
    smtp,
    wahaBaseUrl,
    wahaApiKey,
  } = opts;

  const kind = String(commentData.kind || 'update').toLowerCase() === 'close' ? 'close' : 'update';
  const authorEmail = String(commentData.authorEmail || '')
    .toLowerCase()
    .trim();
  const recipients = resolveCommentRecipients(ticketData, authorEmail);

  if (recipients.length === 0) {
    logger.info(
      `[ticketNotify] commentaire sans destinataire (auteur seul / pas de créateur-assigné) ticket=${ticketId} comment=${commentId}`
    );
    return { notified: [], skipped: 'no_recipients', kind };
  }

  const ticket = {
    ticketId,
    title: String(ticketData.title || ''),
    site: ticketData.site || null,
  };
  const comment = {
    body: String(commentData.body || ''),
    kind,
    authorName: String(commentData.authorName || ''),
    authorEmail,
    attachmentUrl: commentData.attachmentUrl || null,
  };

  const isClose = kind === 'close';
  const bodyPreview = comment.body.trim();
  const descPreview =
    bodyPreview.length > 280 ? `${bodyPreview.slice(0, 277)}…` : bodyPreview;

  const waText = [
    isClose ? `🎫 *YameHome — ticket clôturé*` : `💬 *YameHome — nouveau commentaire*`,
    ``,
    `*${ticket.title || 'Ticket'}*`,
    ticket.site ? `Site : ${ticket.site}` : null,
    comment.authorName || comment.authorEmail
      ? `Par : ${comment.authorName || comment.authorEmail}`
      : null,
    descPreview ? `` : null,
    descPreview || null,
    comment.attachmentUrl ? `PJ : ${comment.attachmentUrl}` : null,
    ``,
    `Ouvre l’app → Tickets.`,
  ]
    .filter((l) => l != null)
    .join('\n');

  const notified = [];

  for (const toEmail of recipients) {
    let emailOk = false;
    if (smtp && smtp.pass) {
      try {
        await sendTicketCommentEmail({ ticket, comment, smtp, toEmail });
        emailOk = true;
      } catch (e) {
        logger.error('[ticketNotify] email commentaire échoué', toEmail, e.message || e);
      }
    } else {
      logger.warn(
        `[ticketNotify] SMTP absent — email commentaire non envoyé ticket=${ticketId} → ${toEmail}`
      );
    }

    const phone = await resolveNotifyPhone(db, toEmail);
    if (!phone) {
      logger.info(`[ticketNotify] pas de notifyPhone pour ${toEmail} — email seul (commentaire)`);
      notified.push({ toEmail, email: emailOk, whatsapp: false, reason: 'no_notify_phone' });
      continue;
    }

    if (!wahaBaseUrl || !String(wahaApiKey || '').trim()) {
      logger.warn(
        `[ticketNotify] WAHA non configuré — WhatsApp commentaire non envoyé ticket=${ticketId} → ${toEmail}`
      );
      notified.push({
        toEmail,
        email: emailOk,
        whatsapp: false,
        reason: 'waha_not_configured',
        phone,
      });
      continue;
    }

    try {
      const waResult = await sendTicketWhatsApp(wahaBaseUrl, wahaApiKey, phone, waText);
      if (!waResult || !waResult.ok) {
        logger.warn(
          `[ticketNotify] WhatsApp commentaire non envoyé ticket=${ticketId} → ${toEmail}`,
          waResult?.reason || 'unknown',
          waResult?.chatId || ''
        );
        notified.push({
          toEmail,
          email: emailOk,
          whatsapp: false,
          reason: waResult?.reason || 'waha_failed',
          phone,
        });
        continue;
      }
      notified.push({
        toEmail,
        email: emailOk,
        whatsapp: true,
        phone,
        chatId: waResult.chatId,
      });
    } catch (e) {
      logger.error('[ticketNotify] WhatsApp commentaire échoué', toEmail, e.message || e);
      notified.push({
        toEmail,
        email: emailOk,
        whatsapp: false,
        reason: 'waha_exception',
        phone,
      });
    }
  }

  return { notified, kind, commentId };
}

module.exports = {
  notifyTicketAssignee,
  notifyTicketComment,
  resolveCommentRecipients,
  sendTicketAssignedEmail,
  sendTicketCommentEmail,
  sendTicketWhatsApp,
  phoneToWahaChatId,
  resolveNotifyPhone,
};
