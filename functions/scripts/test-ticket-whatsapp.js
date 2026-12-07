'use strict';

/**
 * Test local notif WhatsApp ticket (dry-run ou --send).
 * Usage:
 *   node scripts/test-ticket-whatsapp.js
 *   node scripts/test-ticket-whatsapp.js --send
 */

const { execSync } = require('child_process');
const {
  notifyTicketAssignee,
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

async function main() {
  const send = process.argv.includes('--send');
  const chatId = phoneToWahaChatId(TEST_PHONE);
  console.log('phone → chatId:', TEST_PHONE, '→', chatId);
  if (!chatId) {
    console.error('chatId invalide');
    process.exit(1);
  }

  const sample = {
    title: 'Test notif ticket WA',
    description: 'Smoke test agent — ignorer.',
    createdByName: 'Agent',
    createdByEmail: 'agent@test.local',
    dueDate: null,
    site: 'Test',
    assigneeEmail: 'test@local',
  };

  if (!send) {
    console.log('dry-run OK — relancer avec --send pour envoi réel.');
    console.log('payload title:', sample.title);
    return;
  }

  const key = readWahaKey();
  if (!key) {
    console.error('WAHA_API_KEY vide');
    process.exit(1);
  }

  const { sendWahaText } = require('../wahaClient');
  const text = [
    '🎫 *YameHome — nouveau ticket*',
    '',
    `*${sample.title}*`,
    `Site : ${sample.site}`,
    '',
    sample.description,
    '',
    'Ouvre l’app → Tickets → À faire.',
  ].join('\n');

  const result = await sendWahaText(
    WAHA_SEND_BASE_URL,
    key,
    TEST_PHONE,
    text,
    'ticketNotifyTest'
  );
  console.log('result:', { ok: result.ok, reason: result.reason || null, chatId: result.chatId });
  if (!result.ok) process.exit(1);
  console.log('OK — vérifier WhatsApp destinataire test.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
