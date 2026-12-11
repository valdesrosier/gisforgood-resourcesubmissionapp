# Events table creation script

`create_events_table.py` creates the **DRP Events** hosted table (see
[ADR-0005](../../docs/adr/0005-events-table.md)): the registry of Disaster Response Program (DRP)
events, one row per disaster event. A catalog administrator runs it once. It never edits existing items:
it stops if a service with the same name already exists.

## Prerequisites

- An ArcGIS Online account allowed to create hosted feature layers in the GIS for Good org.
- Python 3.10+ with `pip install arcgis openpyxl`.
- Run it from a repository checkout. The `hzrd_type` coded-value domain is read from
  `docs/schema/G4G v6.xlsx`.

## Usage

```bash
# Preview the service and table definition (no sign-in, no changes)
python scripts/events-table/create_events_table.py --dry-run

# Create the table (prompts for the password)
python scripts/events-table/create_events_table.py --username <you> \
    --folder "GIS for Good Resource Hub" --group <group id> [--group <group id>] [--public-view]

# Or use a stored arcgis profile
python scripts/events-table/create_events_table.py --profile g4g --group <group id>
```

| Option | Purpose |
|---|---|
| `--name` | Service name (default `DRP_Events`) |
| `--folder` | Destination folder in your content |
| `--group` | Shares the table (and the public view) with a group, so the app can read and add events. Repeatable |
| `--public-view` | Also creates a read-only `<name>_public` view shared with everyone (for Experience Builder) |

## What it creates

A feature service with one table, `Events`. It allows Create, Query and Update; Delete is not enabled,
because resource records keep denormalized copies of the event fields. Editor tracking is on.

| Field | Type | Notes |
|---|---|---|
| `GlobalID` | GlobalID | The event key ([ADR-0005](../../docs/adr/0005-events-table.md)) |
| `glide_number` | string(20), optional | Non-unique index `glide_number_idx`, e.g. `EQ-2023-000015-TUR`. Never repeats when filled in: the app checks before adding (a unique index would also reject a second blank) |
| `hzrd_type` | string(50) | Coded-value domain = the v6 `hzrd_type` list |
| `event_name` | string(255) | Required by the app. Non-unique index `event_name_idx` |
| `event_start_date` | date | Optional |
| `event_desc` | string(1000) | Optional |
| `country_iso3` | string(3) | The ISO3 suffix of the GLIDE number, else the country picked for the resource |
| `CreationDate`, `Creator`, `EditDate`, `Editor` | editor tracking | |

The script reads the definition back and warns if a field or an index is missing.

The live `DRP_Events` table and `DRP_Events_public` view were created with this script
(`--folder "GIS for Good Resource Hub" --group f73fe4a832f34e458f89c4b8fa0093e9 --public-view`): items
`a22cd6cb05ed447da0bca2b452ee7797` and `1119a58cb1c447b78b7ed58d329d0492`. `DRP_Events` was later
also shared with "GIS for Good Resource Assistant - Submission Access" (`9186adcbd0934f028d64ba258c84501a`,
ADR-0008), so submitters can read and add events. Explicitly
listing the editor-tracking fields in `add_to_definition` has not been tested against ArcGIS Online.
If the script warns about them, check that editor tracking is on in the item settings.

## After running

1. The app uses the `DRP_Events` table by default (`ARCGIS_EVENTS_URL` default in `gcapps.json`, and
   `DEFAULT_EVENTS_URL` in `frontend/src/config.ts`). If you create a table at a different URL, set
   `ARCGIS_EVENTS_URL` in the GC Apps Dashboard (or `eventsUrl` in `frontend/public/_config.js` for
   local dev) to the printed table URL (`…/FeatureServer/0`).
2. `EVENTS_URL` in `scripts/xlsform_v5_to_v6.py` points at the read-only `DRP_Events_public` view (the
   form only reads events). Rerun the script to regenerate `docs/schema/G4G v6.xlsx`, then republish the
   Survey123 form.
3. Survey123 can read events with `pulldata("@layer")` but cannot add rows to a second table. New events
   entered in Survey123 must be copied to the Events table by an administrator or a webhook (see
   `docs/migration-v6.md`).
