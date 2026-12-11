# ADR-0006: Schema v6 is published as a fresh survey and layer

## Status
Accepted (schema v6)

## Context
v6 is the first published version of the new catalog schema. The v5 XLSForm was only a draft and was
never published. The current live layer, "GIS 4 Good" (item `521b72274c734fb696ff62ad17d361d6`), has
a different field model: v6 renames, splits and drops many of its fields, and needs longer text fields.
ArcGIS Online can't lengthen a field in place.

## Decision
- The v6 XLSForm is published as a **new survey**, which creates a **new hosted feature layer**. The
  legacy layer is not altered.
- The XLSForm sets every text field length explicitly (`bind::esri:fieldLength`), so the new layer is
  right on first publish. `scripts/gen_codes.py` copies the same lengths into `FIELD_LENGTHS`, which the
  app validates before writing.
- The source layer stays private. Two views on top of it are used by this app, and a third serves readers:
  - `_form`: Create only, geometry required. Written by Survey123 and this app.
  - `_results`: Query only. Read by this app's duplicate check through group sharing (ADR-0008).
  - A public catalog view: Query only. Read by Experience Builder and Sal, not by this app.
- The v6 schema stays clean. It has no fields that exist only for legacy data. Legacy records are
  retrofitted later from an export the user supplies, using the code mapping in
  `docs/migration-v6.md` section 5, without adding fields to the schema.

## Consequences
- Published: source layer item `ec57d39d39c64e7caa66745c9dad64ac`, `_form` view item
  `fcf8cef6f6834351895fe06c419c15fb` (the app's default write target). See `docs/migration-v6.md`
  section 1.
- No field surgery on a live layer. Until go-live, the new layer can be republished freely.
- Every consumer switches URLs and item IDs at go-live: the app, the Survey123 links, Experience
  Builder and Sal.
- Retrofitted records get new object IDs and the load time as `CreationDate`. Their original
  submission dates and creators aren't kept.
