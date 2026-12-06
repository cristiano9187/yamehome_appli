'use strict';

/**
 * Test local alerte WhatsApp nouveau reçu.
 *
 *   node scripts/test-receipt-whatsapp.js
 *   node scripts/test-receipt-whatsapp.js --send
 */

const { execSync } = require('child_process');
const path = require('path');

const {
  buildReceiptCreatedWhatsAppText,
  sendReceiptCreatedWhatsApp,
} = require('../receiptNotifications');
const { phoneToWahaChatId, TEAM_WHATSAPP_NOTIFY_PHONE } = require('../wahaClient');

const WAHA_SEND_BASE_URL = process.env.WAHA_BASE_URL || 'http://82.165.116.138:3000';
const wantSend = process.argv.includes('--send');

const sample = {
  firstName: 'Test',
  lastName: 'Reçu-Agent',
  phone: '+237600000001',
  apartmentName: 'Modena (test)',
  calendarSlug: 'modena-test',
  startDate: '2026-12-22',
  endDate: '2026-12-25',
  totalStayPrice: 96000,
  receiptId: `YH-TEST-${Date.now()}`,
  status: 'VALIDE',
};

const receiptDocId = sample.receiptId;

function resolveWahaKey() {
  if (process.env.WAHA_API_KEY && String(process.env.WAHA_API_KEY).trim()) {
    return String(process.env.WAHA_API_KEY).trim();
  }
  try {
    const out = execSync('firebase functions:secrets:access WAHA_API_KEY', {
      cwd: path.join(__dirname, '..', '..'),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return String(out || '').trim();
  } catch {
    return '';
  }
}

async function main() {
  const text = buildReceiptCreatedWhatsAppText(receiptDocId, sample);
  console.log('=== Dry preview ===');
  console.log(`toPhone: ${TEAM_WHATSAPP_NOTIFY_PHONE}`);
  console.log(`chatId : ${phoneToWahaChatId(TEAM_WHATSAPP_NOTIFY_PHONE)}`);
  console.log('--- message ---');
  console.log(text);
  console.log('---------------');

  if (!wantSend) {
    const dry = await sendReceiptCreatedWhatsApp({
      receiptDocId,
      data: sample,
      dryRun: true,
    });
    console.log('Résultat dry-run:', { ok: dry.ok, dryRun: dry.dryRun });
    console.log('OK — relancer avec --send pour un envoi réel.');
    return;
  }

  const key = resolveWahaKey();
  if (!key) {
    console.error('WAHA_API_KEY introuvable.');
    process.exit(2);
  }

  const result = await sendReceiptCreatedWhatsApp({
    receiptDocId,
    data: sample,
    wahaBaseUrl: WAHA_SEND_BASE_URL,
    wahaApiKey: key,
  });
  console.log('Résultat envoi:', {
    ok: result.ok,
    reason: result.reason || null,
    chatId: result.chatId || null,
  });
  if (!result.ok) process.exit(1);
  console.log('OK — vérifier WhatsApp +237657507671.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
