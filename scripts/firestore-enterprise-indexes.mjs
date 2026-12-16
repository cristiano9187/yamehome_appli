#!/usr/bin/env node
/**
 * Firestore Enterprise edition (database ai-studio-…) has NO automatic single-field indexes:
 * every where()/orderBy() without an explicit index is a full collection scan, billed per scanned document
 * (limit() does not reduce it). This script creates the indexes the app / Cloud Functions rely on.
 *
 * Usage:
 *   node scripts/firestore-enterprise-indexes.mjs            # dry run: shows what would be created
 *   node scripts/firestore-enterprise-indexes.mjs --apply    # creates missing indexes (idempotent)
 *
 * Auth: reuses the Firebase CLI login (firebase login) stored under ~/.config/configstore/firebase-tools.json.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

const PROJECT = 'gen-lang-client-0764402913';
const DATABASE = 'ai-studio-469b45b3-ddc0-4c8a-9d44-563700ba9c68';
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/${DATABASE}`;
const apply = process.argv.includes('--apply');

/** [collection, [[field, 'ASC'|'DESC'], ...]] — keep in sync with where()/orderBy() usage in src/ and functions/. */
const INDEXES = [
  ['agents', [['name', 'ASC']]],
  ['archives', [['phone', 'ASC']]],
  ['archives', [['status', 'ASC']]],
  ['archives', [['endDate', 'ASC']]],
  ['attendance', [['date', 'ASC']]],
  ['authorized_emails', [['email', 'ASC']]],
  ['blocked_dates', [['calendarSlug', 'ASC']]],
  ['blocked_dates', [['date', 'ASC']]],
  ['cash_movements', [['createdAt', 'DESC']]],
  ['cleaning_reports', [['calendarSlug', 'ASC']]],
  ['cleaning_reports', [['dateIntervention', 'ASC']]],
  ['cleaning_reports', [['menageId', 'ASC']]],
  ['cleaning_reports', [['menageId', 'ASC'], ['dateIntervention', 'ASC'], ['calendarSlug', 'ASC']]],
  ['clients', [['email', 'ASC']]],
  ['clients', [['lastName', 'ASC']]],
  ['clients', [['phone', 'ASC']]],
  ['employees', [['active', 'ASC']]],
  ['employees', [['name', 'ASC']]],
  ['employees', [['active', 'ASC'], ['name', 'ASC']]],
  ['finance_entries', [['date', 'ASC']]],
  ['keybox_code_reveals', [['at', 'DESC']]],
  ['obligation_occurrence_suppressions', [['periodYm', 'ASC']]],
  ['obligation_occurrences', [['periodYm', 'ASC']]],
  ['obligation_one_offs', [['periodYm', 'ASC']]],
  ['obligation_templates', [['category', 'ASC']]],
  ['prepaid_electricity_tokens', [['unitSlug', 'ASC']]],
  ['pro_invoices', [['createdAt', 'DESC']]],
  ['prospects', [['updatedAt', 'DESC']]],
  ['prospects', [['phone', 'ASC']]],
  ['prospects', [['firstName', 'ASC']]],
  ['prospects', [['lastName', 'ASC']]],
  ['prospects', [['startDate', 'ASC']]],
  ['prospects', [['endDate', 'ASC']]],
  ['public_calendar', [['type', 'ASC']]],
  ['public_calendar', [['ref_id', 'ASC']]],
  ['public_calendar', [['ref_id', 'ASC'], ['type', 'ASC']]],
  ['receipts', [['createdAt', 'DESC']]],
  ['receipts', [['phone', 'ASC']]],
  ['receipts', [['receiptId', 'ASC']]],
  ['receipts', [['calendarSlug', 'ASC']]],
  ['receipts', [['apartmentName', 'ASC']]],
  ['receipts', [['status', 'ASC']]],
  ['receipts', [['endDate', 'ASC']]],
  ['receipts', [['status', 'ASC'], ['endDate', 'ASC']]],
  ['tickets', [['assigneeEmail', 'ASC']]],
  ['tickets', [['createdByUid', 'ASC']]],
  ['tickets', [['createdAt', 'ASC']]],
  ['tickets', [['updatedAt', 'DESC']]],
];

const ORDER = { ASC: 'ASCENDING', DESC: 'DESCENDING' };
const sig = (fields) => fields.map((f) => `${f.fieldPath}:${f.order}`).join(',');

async function accessToken() {
  const conf = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.config', 'configstore', 'firebase-tools.json'), 'utf8'));
  const t = conf.tokens || {};
  if (t.access_token && Number(t.expires_at || 0) > Date.now() + 60_000) return t.access_token;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: t.refresh_token,
      client_id: t.client_id || '563584335869-fgrhgmd47bqnekij5i8b5pr03ho849e6.apps.googleusercontent.com',
      client_secret: t.client_secret || 'j9iVZfS8kkCEFUPaAeJV0sAi',
    }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error('token refresh failed: ' + JSON.stringify(j));
  return j.access_token;
}

const token = await accessToken();
const api = async (url, init = {}) => {
  const r = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${r.status} ${JSON.stringify(body).slice(0, 300)}`);
  return body;
};

const existing = new Set();
for (const col of new Set(INDEXES.map(([c]) => c))) {
  let pageToken = '';
  do {
    const res = await api(`${BASE}/collectionGroups/${col}/indexes${pageToken ? `?pageToken=${pageToken}` : ''}`);
    for (const ix of res.indexes || []) {
      existing.add(`${col}|${sig((ix.fields || []).filter((f) => f.fieldPath !== '__name__'))}`);
    }
    pageToken = res.nextPageToken || '';
  } while (pageToken);
}

let created = 0;
let skipped = 0;
for (const [col, fields] of INDEXES) {
  const fieldDefs = fields.map(([fieldPath, dir]) => ({ fieldPath, order: ORDER[dir] }));
  const key = `${col}|${sig(fieldDefs)}`;
  if (existing.has(key)) {
    skipped++;
    continue;
  }
  console.log(`${apply ? 'create' : 'would create'}  ${col}  ${sig(fieldDefs)}`);
  if (apply) {
    await api(`${BASE}/collectionGroups/${col}/indexes`, {
      method: 'POST',
      body: JSON.stringify({ queryScope: 'COLLECTION', density: 'DENSE', fields: fieldDefs }),
    });
    created++;
  }
}
console.log(JSON.stringify({ apply, alreadyPresent: skipped, created, planned: INDEXES.length }));
