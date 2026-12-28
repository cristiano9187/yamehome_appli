/**
 * Receipt copy UI result: success only after a real send; failures stay errors.
 *
 *   npx --yes tsx scripts/test-receipt-copy-result.mjs
 */

import {
  describeReceiptCopyResult,
  receiptCopySendSucceeded,
} from '../src/utils/receiptCopyResult.ts';

function assert(cond, msg) {
  if (!cond) {
    console.error('FAIL:', msg);
    process.exit(1);
  }
}

const failedWhatsApp = {
  ok: false,
  reason: 'send_failed',
  whatsapp: { attempted: true, sent: false, skipped: false, reason: 'waha_failed', phone: '690000001' },
  email: { attempted: false, sent: false, skipped: true, reason: 'missing_email' },
  destinations: { phone: '690000001', email: '', missingPhone: false, missingEmail: true },
};

assert(receiptCopySendSucceeded(failedWhatsApp) === false, 'failed WhatsApp is not success');
const failedDescribed = describeReceiptCopyResult(failedWhatsApp);
assert(failedDescribed.type === 'error', `failed send must be error, got ${failedDescribed.type}`);
assert(!/WhatsApp envoyé/i.test(failedDescribed.message), 'failed send must not claim WhatsApp was sent');

const empty = describeReceiptCopyResult(null);
assert(empty.type === 'error', 'missing result is error');
assert(receiptCopySendSucceeded(undefined) === false, 'undefined result is not success');

const permissionLike = describeReceiptCopyResult({
  ok: false,
  whatsapp: { attempted: false, sent: false, skipped: true },
  email: { attempted: false, sent: false, skipped: true },
});
assert(permissionLike.type === 'error', 'no channel sent must not show success');

const agentSend = {
  ok: true,
  reason: null,
  whatsapp: { attempted: true, sent: true, skipped: false, phone: '690000001' },
  email: { attempted: false, sent: false, skipped: true, reason: 'missing_email' },
  destinations: { phone: '690000001', email: '', missingPhone: false, missingEmail: true },
};
assert(receiptCopySendSucceeded(agentSend) === true, 'non-admin successful WhatsApp send');
const agentDescribed = describeReceiptCopyResult(agentSend);
assert(agentDescribed.type === 'success', 'successful agent send shows success');
assert(/WhatsApp envoyé/.test(agentDescribed.message), 'success message names WhatsApp send');

const emailOnly = {
  ok: true,
  whatsapp: { attempted: false, sent: false, skipped: true, reason: 'missing_phone' },
  email: { attempted: true, sent: true, skipped: false, email: 'guest@example.com' },
  destinations: { phone: '', email: 'guest@example.com', missingPhone: true, missingEmail: false },
};
assert(receiptCopySendSucceeded(emailOnly) === true, 'email-only real send is success');
assert(describeReceiptCopyResult(emailOnly).type === 'success', 'email-only send shows success');

const looksOkButNothingSent = {
  ok: true,
  whatsapp: { attempted: false, sent: false, skipped: true, reason: 'missing_phone' },
  email: { attempted: false, sent: false, skipped: true, reason: 'missing_email' },
};
assert(receiptCopySendSucceeded(looksOkButNothingSent) === false, 'ok flag without a send is not success');
assert(describeReceiptCopyResult(looksOkButNothingSent).type === 'error', 'ok flag without a send stays error');

console.log('test-receipt-copy-result: ok');
