import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';
import { ReceiptData } from '../types';
import { buildReceiptPdfBlob } from './generateReceiptPdf';
import { buildReceiptFileName } from './receiptCalculations';
import {
  describeReceiptCopyResult,
  receiptCopySendSucceeded,
  type ReceiptCopySendResult,
} from './receiptCopyResult';

export type { ReceiptCopyChannelResult, ReceiptCopySendResult } from './receiptCopyResult';
export { describeReceiptCopyResult, receiptCopySendSucceeded };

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
