# ADR-0009 — Bulk import: a client-side queue of one-by-one reviews, and a separate legacy migration

## Status
Accepted (schema v6).

## Context
Contributors want to add many resources at once: a list of links someone gathered (often from ChatGPT or
Claude, which invent plausible but dead links), a spreadsheet, or the legacy "GIS 4 Good" catalog (120
records, older schema). Every record still needs a person's review: the catalog is curated, and the AI
draft is a suggestion (ADR-0007). The API has per-request limits (SSRF guard, size, timeouts), and the
model gateway (APIM) and ScreenshotOne are rate-limited and paid per call.

## Decision
**Bulk import page in the app** (any member of the Submission Access group, ADR-0008):

- **Input:** links pasted one per line (chat-style lists, bullets and Markdown are tolerated), or a CSV/XLSX
  from the downloadable template (`url` required; `name`, `notes`, `drp`, `glide` optional). At most
  **50 rows** per batch (`BULK_MAX_ROWS`); a larger batch is rejected with a message, not truncated.
- **Pre-check before any AI work:** URLs are normalized and exact duplicates within the batch dropped;
  each link is checked once by `/api/linkcheck` (the browser can't, because of CORS). Dead links
  (no DNS, 404/410, soft 404 pages) are flagged and not scanned; unreachable sites need attention and
  can be scanned anyway. Bot-protected sites are scanned normally through the real-browser fallback,
  with a paste box if that fails too (ADR-0010). Exact matches in the catalog (the duplicate check against
  `_results`) are flagged as duplicates without a scan.
- **Scan:** each remaining row goes through the existing `/api/extract` (ArcGIS item path, learned
  corrections included) and screenshot thumbnail, **two at a time** (`BULK_CONCURRENCY`), from the
  browser. There is no server-side batch endpoint: per-URL calls keep the API's per-request limits,
  timeouts and auth unchanged, and a long batch can't hold a server request open. Failed rows can be
  retried.
- **Review queue:** statuses are scanning, ready to review, needs attention, possible duplicate, dead
  link, submitted and skipped. Opening a row loads the normal review form, with the same validation,
  thumbnail, DRP picker, related-records warning and "Learn from my changes". Each row is submitted on
  its own. There is **no "approve all"**. Rows can be skipped or removed.
- **Persistence:** the queue is kept in the browser's IndexedDB (`g4g-bulk-import`), per browser
  profile, so a refresh or sign-out doesn't lose a batch. It never goes to the server. The page shows a
  summary when every row is finished.

**One-time legacy migration script** (`scripts/legacy-migration/migrate_legacy.py`), not the app page:

- `review` reads the legacy layer **read-only** (or an export), maps the fields shared with v6
  deterministically (migration-v6.md section 5), and asks `/api/extract` only for new or unmappable
  fields. It writes a review spreadsheet with the proposed, mapped and AI values, flags and the source
  objectid. Contact fields are never read.
- `load` validates the reviewed rows. It writes to the v6 source layer only with `--apply`, after the
  catalog owner approves the file, and copies the thumbnail attachments. The legacy layer is never
  written to.

## Consequences
- Bulk import costs the same per resource as single submissions, and the link check saves the AI cost of
  dead links. Two concurrent scans keep a 50-link batch to a few minutes without bursting the gateway.
- A batch lives in one browser. Another device or a cleared browser storage starts over, and records
  already submitted stay in the catalog.
- The legacy records go through a spreadsheet review instead of 120 form reviews. Their legacy values are
  kept, and the AI only fills gaps, so the person reviews flags rather than every field.
- Bulk-imported resources go through the same `_form` write and the same related-records warning as single
  submissions, so ADR-0001, ADR-0003 and ADR-0008 still hold.
