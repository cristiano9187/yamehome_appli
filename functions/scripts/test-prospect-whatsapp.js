'use strict';

/**
 * Test local alerte WhatsApp nouvelle réservation.
 *
 * Usage :
 *   node scripts/test-prospect-whatsapp.js              # dry-run (défaut)
 *   node scripts/test-prospect-whatsapp.js --send       # envoi réel WAHA
 *
 * Pour --send : lit WAHA_API_KEY depuis l’env, sinon `firebase functions:secrets:access WAHA_API_KEY`.
 */

const { execSync } = require('child_process');
const path = require('path');

const {
  buildProspectCreatedWhatsAppText,
  sendProspectCreatedWhatsApp,
  PROSPECT_WHATSAPP_NOTIFY_PHONE,
} = require('../prospectNotifications');
const { phoneToWahaChatId } = require('../wahaClient');

const WAHA_SEND_BASE_URL = process.env.WAHA_BASE_URL || 'http://82.165.116.138:3000';
const wantSend = process.argv.includes('--send');

const sample = {
  firstName: 'Test',
  lastName: 'WhatsApp-Agent',
  phone: '+237600000000',
  apartmentName: 'Studio Yaoundé (test)',
  calendarSlug: 'yaounde-studio-test',
  startDate: '2026-12-20',
  endDate: '2026-12-23',
  totalStayPrice: 75000,
  source: 'SITE_WEB',
};

const prospectId = `test-wa-${Date.now()}`;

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
  } catch (e) {
    return '';
  }
}

async function main() {
  const text = buildProspectCreatedWhatsAppText(prospectId, sample);
  const chatId = phoneToWahaChatId(PROSPECT_WHATSAPP_NOTIFY_PHONE);

  console.log('=== Dry preview ===');
  console.log(`toPhone: ${PROSPECT_WHATSAPP_NOTIFY_PHONE}`);
  console.log(`chatId : ${chatId}`);
  console.log('--- message ---');
  console.log(text);
  console.log('---------------');

  if (!wantSend) {
    const dry = await sendProspectCreatedWhatsApp({
      prospectId,
      data: sample,
      dryRun: true,
    });
    console.log('Résultat dry-run:', { ok: dry.ok, dryRun: dry.dryRun, toPhone: dry.toPhone });
    console.log('OK — relancer avec --send pour un envoi réel via WAHA.');
    return;
  }

  const key = resolveWahaKey();
  if (!key) {
    console.error('WAHA_API_KEY introuvable (env ou firebase secrets:access).');
    process.exit(2);
  }

  console.log(`Envoi réel via ${WAHA_SEND_BASE_URL}/api/sendText …`);
  const result = await sendProspectCreatedWhatsApp({
    prospectId,
    data: sample,
    wahaBaseUrl: WAHA_SEND_BASE_URL,
    wahaApiKey: key,
  });
  console.log('Résultat envoi:', {
    ok: result.ok,
    reason: result.reason || null,
    chatId: result.chatId || null,
    toPhone: result.toPhone,
  });
  if (!result.ok) process.exit(1);
  console.log('OK — vérifier WhatsApp sur +237657507671.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
