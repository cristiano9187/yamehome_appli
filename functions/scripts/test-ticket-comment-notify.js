'use strict';

/**
 * Smoke local notif commentaire ticket (dry-run destinataires + optionnel --send WA).
 * Usage:
 *   node scripts/test-ticket-comment-notify.js
 *   node scripts/test-ticket-comment-notify.js --send
 */

const { execSync } = require('child_process');
const {
  resolveCommentRecipients,
  phoneToWahaChatId,
} = require('../ticketNotifications');

const WAHA_SEND_BASE_URL = 'http://82.165.116.138:3000';
const TEST_PHONE = process.env.TICKET_WA_TEST_PHONE || '+237657507671';

function readWahaKey() {
  if (process.env.WAHA_API_KEY) return String(process.env.WAHA_API_KEY).trim();
  try {
    return String(
      execSync('firebase functions:secrets:access WAHA_API_KEY', {
        cwd: require('path').join(__dirname, '..', '..'),
        encoding: 'utf8',
      })
    ).trim();
  } catch (e) {
    console.error('Impossible de lire WAHA_API_KEY (env ou firebase secrets).');
    process.exit(1);
  }
}

function assert(cond, msg) {
  if (!cond) {
    console.error('FAIL:', msg);
    process.exit(1);
  }
}

async function main() {
  const send = process.argv.includes('--send');

  const ticket = {
    title: 'Test notif commentaire',
    createdByEmail: 'creator@yamehome.test',
    assigneeEmail: 'assignee@yamehome.test',
    site: 'Test',
  };

  const recipientsUpdate = resolveCommentRecipients(ticket, 'other@yamehome.test');
  assert(
    recipientsUpdate.length === 2 &&
      recipientsUpdate.includes('creator@yamehome.test') &&
      recipientsUpdate.includes('assignee@yamehome.test'),
    'créateur + assigné attendus'
  );

  const recipientsAuthorIsAssignee = resolveCommentRecipients(
    ticket,
    'assignee@yamehome.test'
  );
  assert(
    recipientsAuthorIsAssignee.length === 1 &&
      recipientsAuthorIsAssignee[0] === 'creator@yamehome.test',
    'auteur assigné exclu → créateur seul'
  );

  const recipientsSamePerson = resolveCommentRecipients(
    { createdByEmail: 'same@yamehome.test', assigneeEmail: 'same@yamehome.test' },
    'same@yamehome.test'
  );
  assert(recipientsSamePerson.length === 0, 'auteur = créateur = assigné → aucun destinataire');

  const chatId = phoneToWahaChatId(TEST_PHONE);
  console.log('recipients dry-run OK');
  console.log('phone → chatId:', TEST_PHONE, '→', chatId);
  if (!chatId) {
    console.error('chatId invalide');
    process.exit(1);
  }

  if (!send) {
    console.log('dry-run OK — relancer avec --send pour envoi WA réel (message commentaire).');
    return;
  }

  const key = readWahaKey();
  if (!key) {
    console.error('WAHA_API_KEY vide');
    process.exit(1);
  }

  const { sendWahaText } = require('../wahaClient');
  const text = [
    '💬 *YameHome — nouveau commentaire*',
    '',
    `*${ticket.title}*`,
    `Site : ${ticket.site}`,
    'Par : Agent smoke',
    '',
    'Smoke test agent — ignorer.',
    '',
    'Ouvre l’app → Tickets.',
  ].join('\n');

  const result = await sendWahaText(
    WAHA_SEND_BASE_URL,
    key,
    TEST_PHONE,
    text,
    'ticketCommentNotifyTest'
  );
  console.log('result:', { ok: result.ok, reason: result.reason || null, chatId: result.chatId });
  if (!result.ok) process.exit(1);
  console.log('OK — vérifier WhatsApp destinataire test.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
