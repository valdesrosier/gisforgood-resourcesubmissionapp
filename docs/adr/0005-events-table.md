# ADR-0005 — Disaster events live in an Events table; the GLIDE number is optional

## Status
Accepted (schema v6). Revised: the GLIDE number became optional, and events are keyed by GlobalID.

## Context
Disaster Response Program (DRP) resources belong to a specific disaster event. The v5 draft proposed an internal
`event_id` (`EVT-YYYY-NNNN`) typed by hand on each resource, which invites typos and needs a
separate registry to mean anything.

[GLIDE](https://glidenumber.net) is the shared identifier for disasters used across the humanitarian
system: `XX-YYYY-NNNNNN-ISO`, for example `EQ-2023-000015-TUR` (hazard code, year, 6-digit sequence,
ISO3 country). The v6 `hzrd_type` labels already use the GLIDE two-letter hazard codes. Many events
the program works on never get a GLIDE number, so it can't be required.

Experience Builder and Sal read one flat layer and can't join tables.

## Decision
- A required **`drp_YN`** question sits next to the URL. A DRP resource belongs to exactly one disaster
  event. Its **`glide_number`** is optional; when given, the format is validated with
  `^[A-Z]{2}-\d{4}-\d{6}-[A-Z]{3}$`. The event name and hazard are required; the start date and
  description are optional.
- A hosted **Events table** holds one row per event, identified by its **GlobalID**: GLIDE number,
  hazard type, name, start date, description, ISO3 country. Its URL defaults to the `DRP_Events` table
  and can be overridden (`ARCGIS_EVENTS_URL` / `_config.js` `eventsUrl`). It is created by
  `scripts/events-table/create_events_table.py`.
- **A GLIDE number is never registered twice**, and may be blank. A unique index can't express that
  (it would also reject a second blank), so the table has non-unique indexes on `glide_number` and
  `event_name`, and the app checks the table just before it adds an event.
- In the app, the contributor picks the disaster from a searchable list of the Events rows (by name or
  GLIDE number; events without a GLIDE number are listed by name):
  - **Picked:** the event's details are shown read-only below the picker and copied to the resource.
  - **New disaster:** a "Submit a new disaster" option opens editable fields for the GLIDE number
    (optional), hazard, name, start date and description. With a GLIDE number, the hazard is prefilled
    from its prefix and the region from its ISO3 suffix. If the typed GLIDE number is already
    registered, the app selects that event instead. Without one, an event with the same name, hazard
    and start date is offered for reuse.
  - On submit, the app re-reads the table and reuses a matching event (same GLIDE number; or, without
    a GLIDE number, same name, hazard and compatible start date). Otherwise it adds the Events row
    **first**, then writes the resource.
- The resource layer keeps **denormalized copies** (`glide_number` when there is one, `event_hzrd_type`,
  `event_name`, `event_start_date`, `event_desc`) so consumers need no join. It has no event key field:
  a resource matches its event by GLIDE number, or by name and start date when there is none. The
  event's hazard is prefilled into `hzrd_type` (`select_own`) and stays editable.
- DRP resources always get `drpHub_visibility = yes`.
- The XLSForm reads the table with `pulldata("@layer", "getRecord", …)` by GLIDE number.

## Consequences
- One identifier per event across the catalog, consistent with partner systems where a GLIDE number
  exists; events without one are still recorded.
- GLIDE uniqueness is enforced by the app, not the table. Two contributors adding the same event at
  the same moment could both pass the check; an admin merges such rows (rare, and harmless to the
  resources, which keep their own copies).
- Denormalized copies can drift if an event row is corrected later. Corrections need an admin update of
  the matching resource records.
- Survey123 can't add rows to the Events table and looks events up only by GLIDE number. New events
  entered there exist only on the resource until an admin or webhook copies them (see
  `docs/migration-v6.md`).