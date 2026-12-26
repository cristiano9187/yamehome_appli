'use strict';

/**
 * Dry-run: receipt copy destinations and send orchestration (no real WhatsApp / email).
 *
 *   node scripts/test-receipt-copy-send.js
 */

const assert = require('assert');
const {
  resolveReceiptCopyDestinations,
  sendReceiptCopyToClient,
  decodePdfBase64,
  buildReceiptCopyFileName,
} = require('../receiptCopySend');
const { TEAM_WHATSAPP_NOTIFY_PHONE, phoneToWahaChatId } = require('../wahaClient');

const MINI_PDF = Buffer.from('%PDF-1.1\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n').toString('base64');

function sample(overrides) {
  return {
    firstName: 'Amina',
    lastName: 'Test',
    phone: '690000001',
    email: '',
    apartmentName: 'Modena',
    startDate: '2026-12-22',
    endDate: '2026-12-25',
    receiptId: 'YH-COPY-TEST',
    status: 'VALIDE',
    createdAt: '2026-12-26T14:05:00.000Z',
    ...overrides,
  };
}

async function run() {
  const missingPhone = resolveReceiptCopyDestinations(sample({ phone: '', email: '' }));
  assert.strictEqual(missingPhone.missingPhone, true);
  assert.strictEqual(missingPhone.sendWhatsApp, false);
  assert.strictEqual(missingPhone.sendEmail, false);
  assert.notStrictEqual(missingPhone.phone, TEAM_WHATSAPP_NOTIFY_PHONE);

  const whatsappOnly = resolveReceiptCopyDestinations(sample({ email: '' }));
  assert.strictEqual(whatsappOnly.sendWhatsApp, true);
  assert.strictEqual(whatsappOnly.sendEmail, false);
  assert.strictEqual(whatsappOnly.phone, '690000001');
  assert.ok(whatsappOnly.chatId);
  assert.notStrictEqual(whatsappOnly.chatId, phoneToWahaChatId(TEAM_WHATSAPP_NOTIFY_PHONE));

  const both = resolveReceiptCopyDestinations(sample({ email: 'guest@example.com' }));
  assert.strictEqual(both.sendWhatsApp, true);
  assert.strictEqual(both.sendEmail, true);
  assert.strictEqual(both.email, 'guest@example.com');

  const emailOnly = resolveReceiptCopyDestinations(sample({ phone: '', email: 'guest@example.com' }));
  assert.strictEqual(emailOnly.sendWhatsApp, false);
  assert.strictEqual(emailOnly.missingPhone, true);
  assert.strictEqual(emailOnly.sendEmail, true);

  const invalidEmail = resolveReceiptCopyDestinations(sample({ email: 'not-an-email' }));
  assert.strictEqual(invalidEmail.sendEmail, false);
  assert.strictEqual(invalidEmail.emailInvalid, true);
  assert.strictEqual(invalidEmail.sendWhatsApp, true);

  const decoded = decodePdfBase64(MINI_PDF);
  assert.strictEqual(decoded.ok, true);

  const staffPdfName = buildReceiptCopyFileName(
    sample({
      firstName: 'Aristide',
      lastName: 'Ngantcha',
      apartmentName: 'GALLAGHERS CITY - CHAMBRE STANDARD SIMPLE',
      createdAt: '2026-12-26T14:05:00.000Z',
    })
  );
  assert.strictEqual(staffPdfName, 'reçu_Aristide_Ngantcha_GALLAGHERS_2026-12-26_15h05.pdf');
  assert.ok(!staffPdfName.includes('YH-COPY-TEST'));
  assert.ok(!staffPdfName.includes('RC-'));

  const noDest = await sendReceiptCopyToClient({
    data: sample({ phone: '', email: '' }),
    pdfBase64: MINI_PDF,
    dryRun: true,
  });
  assert.strictEqual(noDest.ok, false);
  assert.strictEqual(noDest.whatsapp.sent, false);
  assert.strictEqual(noDest.whatsapp.reason, 'missing_phone');
  assert.strictEqual(noDest.email.sent, false);

  const waOnly = await sendReceiptCopyToClient({
    data: sample({ email: '' }),
    pdfBase64: MINI_PDF,
    dryRun: true,
  });
  assert.strictEqual(waOnly.ok, true);
  assert.strictEqual(waOnly.whatsapp.sent, true);
  assert.strictEqual(waOnly.email.skipped, true);
  assert.strictEqual(waOnly.email.reason, 'missing_email');
  assert.strictEqual(waOnly.whatsapp.phone, '690000001');
  assert.strictEqual(waOnly.filename, 'reçu_Amina_Test_Modena_2026-12-26_15h05.pdf');

  const waAndMail = await sendReceiptCopyToClient({
    data: sample({ email: 'guest@example.com' }),
    pdfBase64: MINI_PDF,
    dryRun: true,
  });
  assert.strictEqual(waAndMail.ok, true);
  assert.strictEqual(waAndMail.whatsapp.sent, true);
  assert.strictEqual(waAndMail.email.sent, true);
  assert.strictEqual(waAndMail.filename, 'reçu_Amina_Test_Modena_2026-12-26_15h05.pdf');
  assert.strictEqual(waAndMail.whatsapp.phone, '690000001');
  assert.strictEqual(waAndMail.email.email, 'guest@example.com');

  const mailWithoutPhone = await sendReceiptCopyToClient({
    data: sample({ phone: '  ', email: 'guest@example.com' }),
    pdfBase64: MINI_PDF,
    dryRun: true,
  });
  assert.strictEqual(mailWithoutPhone.ok, true);
  assert.strictEqual(mailWithoutPhone.whatsapp.sent, false);
  assert.strictEqual(mailWithoutPhone.whatsapp.reason, 'missing_phone');
  assert.strictEqual(mailWithoutPhone.email.sent, true);

  console.log('test-receipt-copy-send: ok');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
