# ADR-0005 — Disaster events live in an Events table keyed by GLIDE number

## Status
Accepted (schema v6)

## Context
Disaster Response Program (DRP) resources belong to a specific disaster event. The v5 draft proposed an internal
`event_id` (`EVT-YYYY-NNNN`) typed by hand on each resource, which invites typos and needs a
separate registry to mean anything.

[GLIDE](https://glidenumber.net) is the shared identifier for disasters used across the humanitarian
system: `XX-YYYY-NNNNNN-ISO`, for example `EQ-2023-000015-TUR` (hazard code, year, 6-digit sequence,
ISO3 country). The v6 `hzrd_type` labels already use the GLIDE two-letter hazard codes.

Experience Builder and Sal read one flat layer and can't join tables.

## Decision
- A required **`drp_YN`** question sits next to the URL. DRP resources require exactly one
  **`glide_number`** (no internal fallback). The format is validated with
  `^[A-Z]{2}-\d{4}-\d{6}-[A-Z]{3}$`.
- A new hosted **Events table** holds one row per GLIDE number (unique index): hazard type, name, start
  date, description, ISO3 country. Its URL defaults to the `G4G_Events` table and can be overridden
  (`ARCGIS_EVENTS_URL` / `_config.js` `eventsUrl`). It is created by
  `scripts/events-table/create_events_table.py`.
- In the app, the contributor picks the disaster from a searchable list of the Events rows (by GLIDE
  number or name):
  - **Picked:** the event's details are shown read-only below the picker and copied to the resource.
  - **New disaster:** a "Submit a new disaster" option opens editable fields for the GLIDE number,
    hazard, name, start date and description. The hazard is prefilled from the GLIDE prefix and the
    region from the ISO3 suffix. If the typed GLIDE number is already registered, the app selects
    that event instead.
  - On submit, the app adds the Events row **first**, then writes the resource. If another contributor
    added the same GLIDE number meanwhile, the unique index rejects the add and the app reuses the
    existing row.
- The resource layer keeps **denormalized copies** (`event_hzrd_type`, `event_name`, `event_start_date`,
  `event_desc`) so consumers need no join. The event's hazard is prefilled into `hzrd_type`
  (`select_own`) and stays editable.
- DRP resources always get `drpHub_visibility = yes`.
- The XLSForm reads the table with `pulldata("@layer", "getRecord", …)`.

## Consequences
- One identifier per event across the catalog, consistent with partner systems.
- Denormalized copies can drift if an event row is corrected later. Corrections need an admin update of
  the matching resource records.
- Survey123 can't add rows to the Events table. New events entered there exist only on the resource
  until an admin or webhook copies them (see `docs/migration-v6.md`).
- Events without a GLIDE number can't be recorded as DRP resources.
