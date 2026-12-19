# Per-listener Firestore read counters

The production database is Firestore Enterprise free tier (hard cap of 50,000 read units/day, see
`FIRESTORE_ENTERPRISE_INDEXES.md`). Cloud Monitoring shows the daily total per API method but not which screen
or listener produces it. These counters answer that question from a real browser session.

## How it works

`vite.config.ts` aliases `firebase/firestore` to `src/utils/firestoreInstrumented.ts`, which re-exports the SDK and
wraps `onSnapshot`, `getDocs` and `getDoc`. Without the flag the wrappers call the SDK directly and record nothing.
Only counters and collection paths are stored (in the browser's `localStorage`), never document data.

## Using it

1. Open the app with `?fsstats=1` (for example `https://app.yamehome.com/?fsstats=1`). The flag stays on for this
   browser. Use `?fsstats=0` to turn it off.
2. Work normally for a while (calendar, history, tickets, ...).
3. Open the browser console (F12) and run `__fsReadStats()`. It prints a table sorted by estimated reads.
   `__fsReadStatsReset()` starts a new measurement.

## Reading the table

| Column | Meaning |
|--------|---------|
| `listens` / `unlistens` | Subscriptions created / closed. Many subscriptions in a short time means a listener is recreated in a loop. |
| `initialDocs` | Size of the first result of each subscription, summed. Upper bound: every re-subscription re-reads everything. |
| `maxInitial` | Largest first result. Lower bound: only the first subscription reads everything. |
| `changeDocs` | Documents received afterwards because they changed. |
| `getCalls` / `getDocs` | One-off reads (`getDocs`, `getDoc`) and the documents they returned. |
| `min` / `max` | Estimated reads: `maxInitial + changeDocs + getDocs` and `initialDocs + changeDocs + getDocs`. |

The SDK does not report whether a re-subscription resumed without re-reading, so the real cost lies between `min`
and `max`. Compare the totals with `billable_read_units` in Cloud Monitoring for the same period to calibrate.
Enterprise edition may also bill by data size rather than per document, so the counters give a ranking, not an
exact bill.
