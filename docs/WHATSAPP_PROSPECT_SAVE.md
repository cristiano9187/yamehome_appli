# WhatsApp — save prospect (n8n)

HTTPS function `whatsappProspectSave` (Firebase codebase `archive`, `europe-west1`).
The n8n bot can create a CRM prospect after a free-unit check. Auth matches the other
`whatsapp*` HTTP functions: header `X-Yamehome-Key` = secret `WHATSAPP_PROSPECT_LOOKUP_KEY`.

This function writes `prospects` only. It does not create a receipt, does not block dates,
does not write `public_calendar`, and does not send a receipt copy.

## Create payload

`POST` JSON:

| Field | Required | Notes |
|-------|----------|--------|
| `lastName` or `fullName` | yes | `name` is accepted as an alias of `fullName` |
| `phone` | yes | at least 8 digits |
| `apartment` | yes | `apartmentName` alias; TARIFS label |
| `calendarSlug` | yes | unit slug (`unit` alias) |
| `startDate` | yes | `YYYY-MM-DD` |
| `endDate` | yes | `YYYY-MM-DD`, exclusive checkout |
| `firstName` | no | |
| `email` | no | stored if present; client confirmation is still skipped |
| `guestCount` | no | default 1 |
| `notes` | no | |

Saved document: `source: WHATSAPP`, `status: NOUVEAU`, `authorUid: yamehome-whatsapp-bot`.
`totalStayPrice` is the quoted stay (nights × nightly rate). The deposit is not added into that amount.
Older fiches that stored night plus deposit are still displayed with the nightly rate and the deposit apart.

## Occupancy and duplicates

Occupancy is read live from `public_calendar` (`reservation` and `blocked`).
Stay nights are half-open `[startDate, endDate)`. A staff block stored with `start === end`
counts as that night. Save happens only when the verdict is `LIBRE`.

An open prospect (`NOUVEAU`, `A_RELANCER`, `EN_NEGOCIATION`) with the same phone
(last 9 digits) is refused only when it is the same lodging and the stay dates
overlap. Lodging is `calendarSlug` when the existing prospect has one, otherwise
`apartmentName`. Stay nights are half-open `[startDate, endDate)`. An older open
prospect for another lodging or non-overlapping dates does not block the save.

## Refusal codes

| Code | HTTP | Meaning |
|------|------|---------|
| `UNAUTHORIZED` | 401 | missing or invalid API key |
| `METHOD_NOT_ALLOWED` | 405 | not POST |
| `MISSING_FIELDS` | 400 | required field missing or invalid |
| `AMBIGUOUS_UNIT` | 400 | unit cannot be identified uniquely |
| `INVALID_DATES` | 400 | bad range or start in the past |
| `NOT_LIBRE` | 409 | `public_calendar` is occupied or blocked (`occupancy`: `OCCUPE` or `BLOQUE`) |
| `DUPLICATE_OPEN_PROSPECT` | 409 | open prospect already exists for this phone, same lodging, and overlapping stay |
| `CALENDAR_UNAVAILABLE` | 503 | `public_calendar` could not be read |
| `LOOKUP_UNAVAILABLE` | 503 | open-prospect lookup failed |

## Notifications

Creating the document still fires `onProspectCreatedSendEmail`: team email and team WhatsApp.
The client confirmation email is skipped for `authorUid: yamehome-whatsapp-bot`.
Staff-created and website prospects keep the previous confirmation behaviour.

## Test

```bash
cd functions
node scripts/test-whatsapp-prospect-save.js
```

Do not deploy from this change unless a later task asks for it.
