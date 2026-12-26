import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';
import { ReceiptData } from '../types';
import { buildReceiptPdfBlob } from './generateReceiptPdf';
import { buildReceiptFileName } from './receiptCalculations';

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

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function describeReceiptCopyResult(result: ReceiptCopySendResult): { type: 'success' | 'error'; message: string } {
  const wa = result.whatsapp || { attempted: false, sent: false, skipped: true };
  const mail = result.email || { attempted: false, sent: false, skipped: true };
  const phone = (result.destinations?.phone || wa.phone || '').trim();
  const email = (result.destinations?.email || mail.email || '').trim();

  const parts: string[] = [];
  if (wa.reason === 'missing_phone') {
    parts.push('Téléphone du contact client manquant : WhatsApp non envoyé');
  } else if (wa.reason === 'unusable_phone') {
    parts.push(
      phone
        ? `Le téléphone enregistré (${phone}) n’est pas utilisable pour WhatsApp. Aucun autre numéro n’a été utilisé`
        : 'Le téléphone enregistré n’est pas utilisable pour WhatsApp. Aucun autre numéro n’a été utilisé'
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

  const fullyOk = Boolean(wa.sent && (!mail.attempted || mail.sent));
  return {
    type: fullyOk ? 'success' : 'error',
    message: parts.length ? `${parts.join('. ')}.` : 'L’envoi de la copie du reçu a échoué.',
  };
}

export async function sendSavedReceiptCopyToClient(
  receipt: ReceiptData,
  options?: { showPaymentMethods?: boolean }
): Promise<ReceiptCopySendResult> {
  const receiptDocId = String(receipt.id || receipt.receiptId || '').trim();
  if (!receiptDocId) {
    throw new Error('Reçu non enregistré.');
  }

  const blob = await buildReceiptPdfBlob(receipt, {
    showPaymentMethods: options?.showPaymentMethods ?? true,
    proforma: false,
  });
  const pdfBase64 = await blobToBase64(blob);
  const callable = httpsCallable<
    { receiptDocId: string; pdfBase64: string; fileName: string },
    ReceiptCopySendResult
  >(functions, 'sendReceiptCopyToClient');

  const response = await callable({
    receiptDocId,
    pdfBase64,
    fileName: `${buildReceiptFileName(receipt)}.pdf`,
  });
  return response.data;
}
