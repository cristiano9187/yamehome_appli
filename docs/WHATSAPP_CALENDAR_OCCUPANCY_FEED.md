# Calendar occupancy feed (n8n WhatsApp agent)

Cloud Function `calendarOccupancyFeed` (codebase `archive`, `europe-west1`, public, read-only).
Returns a JSON array of `public_calendar` docs (`id`, `start`, `end`, `type`, `client`, `ref_id`, `updatedAt`),
the same shape as the legacy `calendarfeed` Cloud Run service, but cached.

## Why

The production database is Firestore Enterprise free tier (hard cap 50,000 read units/day). The legacy service re-read the
whole collection on every assistant turn (two HTTP nodes in the n8n workflow).

## Cache

| Setting | Value |
|---------|-------|
| Location | in-memory, per function instance (`functions/calendarOccupancyFeed.js`) |
| Fresh TTL | 5 minutes |
| Stale-if-error | up to 60 minutes (served when Firestore fails, e.g. quota exhausted) |
| Max entries | 100 per-unit views + 1 pinned `all` entry |
| Max instances | 2 |
| Single-flight | simultaneous misses share one Firestore read |

Keying: occupancy is identical for every prospect, so **all chats share the `all` entry** (no per-phone key, so concurrent
prospects never evict or re-read for each other). `?unit=<calendar slug>` returns a filtered view of the same data, memoised
under `unit:<slug>` without an extra read. `?refresh=1` bypasses the cache.

Response header `X-Calendar-Cache`: `hit | miss | refresh | stale | error`.

## Verify with 3-4 concurrent chats

1. `curl -s -D - -o /dev/null https://<function-url>/` repeatedly: first call `miss` (or `hit` if warm), then `hit` for 5 min.
2. Fire 4-5 requests in parallel after the TTL: at most one Firestore read (check `billable_read_units` in Cloud Monitoring).
3. Send WhatsApp messages from 3-4 numbers at once: all agents get the same occupancy; the monitoring metric moves by ~1 read per 5 min, not per message.

Test: `node functions/scripts/test-calendar-occupancy-feed.js`.
