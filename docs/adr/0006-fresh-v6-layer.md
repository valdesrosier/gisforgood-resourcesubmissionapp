# ADR-0006: Schema v6 is published as a fresh layer, and v5 records are copied into it

## Status
Accepted (schema v6)

## Context
v6 renames, splits and drops many v5 fields. It also needs longer text fields than the v5 layer has.
ArcGIS Online can't lengthen a field in place, so widening a field means temporary copies and
re-creating it. The v5 layer also carries fields v6 removes, including contact fields that are publicly
queryable.

The v5 "catalog view" (`service_d9e8f948b8464845a273e610041bcd4e`, item `521b72274c734fb696ff62ad17d361d6`)
is not a view: it is the hosted source layer itself. It is shared with Everyone and has Create, Query
and Update capabilities.

## Decision
- The v6 XLSForm is published as a **new survey**, which creates a **new hosted feature layer**. The
  v5 layer is not altered in place.
- The XLSForm sets every text field length explicitly (`bind::esri:fieldLength`), so the new layer is
  right on first publish. `scripts/gen_codes.py` copies the same lengths into `FIELD_LENGTHS`, which the
  app validates before writing.
- The source layer stays private. Two views sit on top of it:
  - `_form`: Create only, geometry required. Written by Survey123 and this app.
  - A public catalog view: Query only. Read by Experience Builder and Sal.
- The 120 v5 records are copied by script, using the code mapping in `docs/migration-v6.md`:
  - GlobalIDs are preserved (`applyEdits` with `useGlobalIds=true`).
  - Thumbnail attachments are copied.
  - The v5 object ID, creation date and creator are kept in `legacy_objectid`, `legacy_created` and
    `legacy_creator`, because editor tracking stamps the copy time and the copying user.
- The v5 layer is unshared, then retired, after every consumer has switched.

## Consequences
- No field surgery on a live layer. The new layer can be rebuilt and the copy rerun until cut-over.
- Every consumer must switch URLs and item IDs at cut-over: the app, the Survey123 links, Experience
  Builder and Sal.
- Object IDs and `CreationDate` change for copied records. Anything that sorts by date or links by
  object ID must use the `legacy_*` fields or GlobalID.
- Until the v5 layer is retired, it still exposes the contact fields. They must be hidden there
  separately and urgently.
