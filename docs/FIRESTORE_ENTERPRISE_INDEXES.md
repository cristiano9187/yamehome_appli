# Firestore Enterprise edition: explicit indexes required

The production database (`ai-studio-469b45b3-ddc0-4c8a-9d44-563700ba9c68`, project `gen-lang-client-0764402913`) is
**Firestore Enterprise edition, free tier (hard cap 50,000 read units/day; enabling billing does not lift it)**.

Unlike Standard edition, Enterprise does **not** create single-field indexes automatically
(`collectionGroups/__default__/fields/*` has an empty `indexConfig` and cannot be updated). A `where()` / `orderBy()`
without a matching index runs as a **full collection scan billed per scanned document**; `limit()` does not reduce it.

Measured 2026-12-16: 20 `clients where phone in [...]` queries cost ~1,700 read units without an index and ~20 with one.

## Keeping indexes in place

`scripts/firestore-enterprise-indexes.mjs` lists every index the app, Cloud Functions and website rely on.

```
node scripts/firestore-enterprise-indexes.mjs           # dry run
node scripts/firestore-enterprise-indexes.mjs --apply   # create missing indexes (idempotent)
```

When you add a new `where()` / `orderBy()` on a collection, add the matching entry to the script and run it with `--apply`.

Do not run `firebase deploy --only firestore:indexes` blindly: `firestore.indexes.json` only lists the composite indexes
and the CLI may offer to delete the indexes created by this script.

## Monitoring

Use `firestore.googleapis.com/api/billable_read_units` (Cloud Monitoring), not `document/read_count`: on Enterprise
edition the second one under-reports (it counted ~10.9k when the quota was already exhausted at 50k units).
