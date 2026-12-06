# WhatsApp receipt lookup (Cloud Function)

**Function:** `whatsappReceiptLookup`  
**URL:** `https://europe-west1-gen-lang-client-0764402913.cloudfunctions.net/whatsappReceiptLookup`  
**Auth:** header `X-Yamehome-Key` (same secret as `WHATSAPP_PROSPECT_LOOKUP_KEY`)

## Query

- `GET`/`POST` with `phone` (digits or WA form)
- Optional `today=YYYY-MM-DD` (defaults to Africa/Douala)

## Response (compact)

- `hasActiveStay` / `hasUpcoming` / `hasPast`
- `receipts[]` from Firestore `receipts` + `archives`
- `clientSummary` — compact (past stay count, last stay label, préférences fiche `clients` si match téléphone)
- `clientDirectory` — `{ id, firstName, lastName }` when `clients` collection matches
- `stayInfo.logement` for n8n SEJOUR prompt (replaces Google Sheets CSV)

Phone matching:
- Cameroon missing-`6` variants (`2376…` ↔ `237…`)
- With/without `+` prefix (exact Firestore `in` on both forms)
- Human spacing as entered in Appli (e.g. `+237 655 82 98 69`)
- Italy `39…` ↔ national without country code (and FR `33…` similarly)
- Query values chunked (Firestore `in` ≤ 10)

## Deploy

```bash
firebase deploy --only functions:archive:whatsappReceiptLookup
```

Core logic (unit-testable): `functions/whatsappReceiptLookupCore.js`  
HTTP handler: `functions/whatsappReceiptLookup.js`
