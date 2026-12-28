export interface ReceiptCopyChannelResult {
  attempted: boolean;
  sent: boolean;
  skipped: boolean;
  reason?: string | null;
  phone?: string | null;
  email?: string | null;
}

export interface ReceiptCopySendResult {
  ok: boolean;
  reason?: string | null;
  whatsapp: ReceiptCopyChannelResult;
  email: ReceiptCopyChannelResult;
  destinations?: {
    phone?: string;
    email?: string;
    missingPhone?: boolean;
    missingEmail?: boolean;
    sendWhatsApp?: boolean;
    sendEmail?: boolean;
  };
}

function channelOf(
  value: ReceiptCopyChannelResult | undefined,
): ReceiptCopyChannelResult {
  return value || { attempted: false, sent: false, skipped: true };
}

/** True only when at least one channel actually delivered and no attempted channel failed. */
export function receiptCopySendSucceeded(result: ReceiptCopySendResult | null | undefined): boolean {
  if (!result || typeof result !== 'object') return false;
  const wa = channelOf(result.whatsapp);
  const mail = channelOf(result.email);
  const anySent = Boolean(wa.sent || mail.sent);
  const attemptedFailed = Boolean((wa.attempted && !wa.sent) || (mail.attempted && !mail.sent));
  return Boolean(result.ok) && anySent && !attemptedFailed;
}

export function describeReceiptCopyResult(
  result: ReceiptCopySendResult | null | undefined,
): { type: 'success' | 'error'; message: string } {
  if (!result || typeof result !== 'object') {
    return { type: 'error', message: 'L’envoi de la copie du reçu a échoué.' };
  }

  const wa = channelOf(result.whatsapp);
  const mail = channelOf(result.email);
  const phone = (result.destinations?.phone || wa.phone || '').trim();
  const email = (result.destinations?.email || mail.email || '').trim();

  const parts: string[] = [];
  if (wa.reason === 'missing_phone') {
    parts.push('Téléphone du contact client manquant : WhatsApp non envoyé');
  } else if (wa.reason === 'unusable_phone') {
    parts.push(
      phone
        ? `Le téléphone enregistré (${phone}) n’est pas utilisable pour WhatsApp. Aucun autre numéro n’a été utilisé`
        : 'Le téléphone enregistré n’est pas utilisable pour WhatsApp. Aucun autre numéro n’a été utilisé',
    );
  } else if (wa.sent) {
    parts.push(phone ? `WhatsApp envoyé au ${phone}` : 'WhatsApp envoyé');
  } else if (wa.attempted) {
    parts.push('échec WhatsApp');
  }

  if (mail.sent) {
    parts.push(email ? `e-mail envoyé à ${email}` : 'e-mail envoyé');
  } else if (mail.attempted) {
    parts.push('échec e-mail');
  } else if (mail.reason === 'missing_email') {
    parts.push(wa.sent ? 'e-mail non renseigné, WhatsApp uniquement' : 'aucun e-mail renseigné');
  } else if (mail.reason === 'invalid_email') {
    parts.push('e-mail renseigné invalide, non envoyé');
  }

  const succeeded = receiptCopySendSucceeded(result);
  return {
    type: succeeded ? 'success' : 'error',
    message: parts.length ? `${parts.join('. ')}.` : 'L’envoi de la copie du reçu a échoué.',
  };
}
