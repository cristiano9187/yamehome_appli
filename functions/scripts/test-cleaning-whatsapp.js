'use strict';

/**
 * Test local alerte WhatsApp anomalie contrôle logement.
 *
 *   node scripts/test-cleaning-whatsapp.js
 *   node scripts/test-cleaning-whatsapp.js --send
 */

const { execSync } = require('child_process');
const path = require('path');

const {
  buildCleaningAnomalieWhatsAppText,
  sendCleaningAnomalieWhatsApp,
  shouldNotifyCleaningAnomalie,
} = require('../cleaningNotifications');
const {
  phoneToWahaChatId,
  TEAM_WHATSAPP_NOTIFY_PHONE,
  buildCleaningDeepLink,
} = require('../wahaClient');

const WAHA_SEND_BASE_URL = process.env.WAHA_BASE_URL || 'http://82.165.116.138:3000';
const wantSend = process.argv.includes('--send');

const sample = {
  menageId: `YH-TEST-${Date.now()}`,
  calendarSlug: 'modena-test',
  dateIntervention: '2026-12-25',
  agentEtape1: 'Alice',
  agentEtape2: 'Bruno',
  status: 'ANOMALIE',
  feedback:
    'Fuite sous l’évier cuisine, onduleur en panne, internet OK. Intervention plombier nécessaire avant prochain check-in.',
  damages: 'Joint évier endommagé',
};

const reportId = `CR-${sample.menageId}-${sample.calendarSlug}-${sample.dateIntervention}`;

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

function assert(cond, msg) {
  if (!cond) {
    console.error('FAIL:', msg);
    process.exit(1);
  }
}

async function main() {
  assert(shouldNotifyCleaningAnomalie('PRÉVU', 'ANOMALIE') === true, 'transition PRÉVU→ANOMALIE');
  assert(shouldNotifyCleaningAnomalie(undefined, 'ANOMALIE') === true, 'création ANOMALIE');
  assert(shouldNotifyCleaningAnomalie('ANOMALIE', 'ANOMALIE') === false, 'pas de double notif');
  assert(shouldNotifyCleaningAnomalie('PRÉVU', 'EFFECTUÉ') === false, 'pas de notif EFFECTUÉ');
  assert(shouldNotifyCleaningAnomalie('ANOMALIE', 'EFFECTUÉ') === false, 'sortie ANOMALIE');

  const link = buildCleaningDeepLink({
    menageId: sample.menageId,
    calendarSlug: sample.calendarSlug,
    dateIntervention: sample.dateIntervention,
  });
  assert(link.includes('view=cleaning'), 'deep link view=cleaning');
  assert(link.includes(`menageId=${encodeURIComponent(sample.menageId)}`), 'deep link menageId');
  assert(link.includes('slug=modena-test'), 'deep link slug');
  assert(link.includes('date=2026-12-25'), 'deep link date');

  const text = buildCleaningAnomalieWhatsAppText(reportId, sample);
  console.log('=== Dry preview ===');
  console.log(`toPhone: ${TEAM_WHATSAPP_NOTIFY_PHONE}`);
  console.log(`chatId : ${phoneToWahaChatId(TEAM_WHATSAPP_NOTIFY_PHONE)}`);
  console.log(`link   : ${link}`);
  console.log('--- message ---');
  console.log(text);
  console.log('---------------');

  assert(text.includes('anomalie contrôle logement'), 'titre message');
  assert(text.includes(link), 'lien dans message');

  const skip = await sendCleaningAnomalieWhatsApp({
    reportId,
    data: { ...sample, status: 'EFFECTUÉ' },
    beforeStatus: 'PRÉVU',
    dryRun: true,
  });
  assert(skip.skipped === true, 'skip EFFECTUÉ');

  if (!wantSend) {
    const dry = await sendCleaningAnomalieWhatsApp({
      reportId,
      data: sample,
      beforeStatus: 'PRÉVU',
      dryRun: true,
    });
    console.log('Résultat dry-run:', { ok: dry.ok, dryRun: dry.dryRun, skipped: dry.skipped || false });
    console.log('OK — assertions passées. Relancer avec --send pour un envoi réel.');
    return;
  }

  const key = resolveWahaKey();
  if (!key) {
    console.error('WAHA_API_KEY introuvable.');
    process.exit(2);
  }

  const result = await sendCleaningAnomalieWhatsApp({
    reportId,
    data: sample,
    beforeStatus: 'PRÉVU',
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
