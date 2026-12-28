'use strict';

/**
 * Staff gate for callable functions.
 * Mirrors app login: main admin emails, approved users/{uid}, or authorized_emails
 * (document id or email field). Any approved agent may send a receipt copy.
 */

const MAIN_ADMIN_EMAILS = new Set(['christian.yamepi@gmail.com', 'cyamepi@gmail.com']);

function normalizeEmail(value) {
  return String(value || '')
    .trim()
    .toLowerCase();
}

function isTruthyApproved(value) {
  return value === true || value === 'true' || value === 1;
}

function isKeyboxGuardOnly(data) {
  return Boolean(data && data.keyboxGuardOnly === true);
}

function profileAllowsReceiptSend(data) {
  if (!data || typeof data !== 'object') return false;
  if (isKeyboxGuardOnly(data)) return false;
  if (isTruthyApproved(data.isApproved)) return true;
  const role = String(data.role || '')
    .trim()
    .toLowerCase();
  return role === 'admin';
}

function whitelistAllowsReceiptSend(data) {
  if (!data || typeof data !== 'object') return false;
  if (isKeyboxGuardOnly(data)) return false;
  return true;
}

function makeHttpsError(HttpsError, code, message) {
  if (typeof HttpsError === 'function') {
    return new HttpsError(code, message);
  }
  const err = new Error(message);
  err.code = code;
  return err;
}

async function readDoc(db, collectionName, id) {
  if (!id) return null;
  const snap = await db.collection(collectionName).doc(id).get();
  if (!snap || !snap.exists) return null;
  return snap.data() || {};
}

async function queryByEmail(db, collectionName, email) {
  if (!email || typeof db.collection(collectionName).where !== 'function') return [];
  const snap = await db.collection(collectionName).where('email', '==', email).limit(5).get();
  if (!snap || snap.empty) return [];
  return (snap.docs || []).map((doc) => (doc && typeof doc.data === 'function' ? doc.data() || {} : {}));
}

/**
 * @param {{ uid?: string, token?: { email?: string } } | null} auth
 * @param {FirebaseFirestore.Firestore} db
 * @param {typeof import('firebase-functions/v2/https').HttpsError} [HttpsError]
 */
async function assertStaffCaller(auth, db, HttpsError) {
  if (!auth || !auth.uid) {
    throw makeHttpsError(HttpsError, 'unauthenticated', 'Connexion requise');
  }

  const rawEmail = String((auth.token && auth.token.email) || '').trim();
  const email = normalizeEmail(rawEmail);
  if (MAIN_ADMIN_EMAILS.has(email)) return { uid: auth.uid, email, reason: 'main-admin' };

  const userByUid = await readDoc(db, 'users', auth.uid);
  if (profileAllowsReceiptSend(userByUid)) {
    return { uid: auth.uid, email, reason: 'users-uid' };
  }

  const emailIds = [];
  if (email) emailIds.push(email);
  if (rawEmail && rawEmail !== email) emailIds.push(rawEmail);

  for (const id of emailIds) {
    const authz = await readDoc(db, 'authorized_emails', id);
    if (authz && whitelistAllowsReceiptSend(authz)) {
      return { uid: auth.uid, email, reason: 'authorized-emails-id' };
    }
  }

  if (email) {
    const authzRows = await queryByEmail(db, 'authorized_emails', email);
    if (authzRows.some(whitelistAllowsReceiptSend)) {
      return { uid: auth.uid, email, reason: 'authorized-emails-field' };
    }
    if (rawEmail && rawEmail !== email) {
      const rawRows = await queryByEmail(db, 'authorized_emails', rawEmail);
      if (rawRows.some(whitelistAllowsReceiptSend)) {
        return { uid: auth.uid, email, reason: 'authorized-emails-field' };
      }
    }

    const usersByEmail = await queryByEmail(db, 'users', email);
    if (usersByEmail.some(profileAllowsReceiptSend)) {
      return { uid: auth.uid, email, reason: 'users-email' };
    }
  }

  throw makeHttpsError(HttpsError, 'permission-denied', 'Accès staff requis');
}

module.exports = {
  MAIN_ADMIN_EMAILS,
  assertStaffCaller,
  profileAllowsReceiptSend,
  whitelistAllowsReceiptSend,
  normalizeEmail,
};
