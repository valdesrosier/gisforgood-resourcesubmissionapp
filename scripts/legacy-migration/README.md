# Legacy catalog migration (one-time)

`migrate_legacy.py` moves the records of the legacy **GIS 4 Good** layer (item
`521b72274c734fb696ff62ad17d361d6`, 120 records) into the v6 source layer. It follows the rules in
[docs/migration-v6.md section 5](../../docs/migration-v6.md#5-later-retrofit-legacy-data) and
[ADR-0009](../../docs/adr/0009-bulk-import.md).

- **The legacy layer is only read.** The script never edits, deletes or adds to it.
- Contact fields (`contact_name`, `contact_email`) are never read. `short_desc`, `existing_url`,
  `duplicate_warn`, `service_type`, the `*_rlvnce` helpers that have no v6 field, the development cycle and
  the creator/creation date are not carried either.
- Nothing reaches the v6 layer until a person has reviewed the spreadsheet **and** someone runs
  `load --apply`. Only do that once the catalog owner approves the reviewed file.

## Requirements

- ArcGIS Pro's Python (`arcgis` and `openpyxl` are included):
  `"C:\Program Files\ArcGIS\Pro\bin\Python\envs\arcgispro-py3\python.exe"`.
- A sign-in that can read the legacy layer: `--pro` uses ArcGIS Pro's active portal; `--profile` uses a
  stored `arcgis` profile. Or use `--input` with a CSV/XLSX export of the layer (with `x`/`y` columns in WGS84).
- For the AI pass, run the app locally (see the main README). The script calls its `/api/extract`
  (`--extract-url`, default `http://127.0.0.1:7071/api/extract`), so the review uses the same prompt,
  ArcGIS-item handling and learned corrections as the review form. Use `--no-ai` for mapping only.

## 1. Review

```powershell
python scripts\legacy-migration\migrate_legacy.py review --pro --limit 5 --out legacy_review_sample.xlsx
python scripts\legacy-migration\migrate_legacy.py review --pro --out legacy_review.xlsx   # all records
```

For each record the script:

1. Maps the fields shared with v6 deterministically (analytics_ai → analytics + ai, environment →
   conservation_environment, mission sector `all` → generic, hazard/DRM gates, DRM subsets → `drm_phase`,
   DRM subsets and development cycle → use cases, the region rename, and so on).
2. Asks `/api/extract` only for the fields that are new in v6 (`resource_format`, `keywords`) or that
   could not be mapped (blank region, sectors without a v6 sub-sector, use cases with nothing to derive…).
   For mapped fields that need a person's judgement, the AI suggestion is shown but not used.
3. Sets the point: country records keep their legacy point; region and multi-country values use the region
   centroid (ADR-0002); Global stays at 0,0.
4. Validates the proposed row with the same rules as `load` and flags anything that would block it.

The spreadsheet has one row per record:

| Column | Meaning |
|---|---|
| `source_objectid`, `source_globalid` | The legacy record |
| `load` | Set to `yes` on each approved row |
| `flags` | Decisions for the reviewer, including `Blocks load: …` |
| `<field>` (blue header) | The proposed v6 value, which is what `load` writes. Yellow = from the AI; orange = mapped value the AI disagrees with (see the cell comment) |
| `x`, `y`, `location_source` | WGS84 point and where it came from |
| `<field>__mapped`, `<field>__ai` | The deterministic mapping and the AI suggestion, for reference |

Multi-select values are comma-separated codes from `shared/choices.generated.ts`; `region_country` is
the label (`docs/schema/media/region_country_centroids.csv`). The `legend` sheet repeats this.

## 2. Load (approval required)

```powershell
# Offline dry run: validates the rows marked load = yes; no sign-in, nothing is read or written.
python scripts\legacy-migration\migrate_legacy.py load --review legacy_review.xlsx
# Writes to the v6 source layer. Only after the reviewed file is approved.
python scripts\legacy-migration\migrate_legacy.py load --review legacy_review.xlsx --pro --apply
```

With `--apply` the script:

- Adds the approved rows to the v6 **source layer** in batches of 50, keeping the legacy GlobalIDs when the
  layer supports it (`--new-globalids` to turn that off).
- Skips rows whose URL or GlobalID is already in the layer, so a re-run doesn't duplicate records.
- Copies each record's image attachment from the legacy layer as the thumbnail (keyword `thumbnail`).
- Refuses to run while any approved row is blocked, unless `--skip-invalid` is passed.

Afterwards, check the counts and attachments read-only.

## Tests

```powershell
python -m unittest discover -s scripts\legacy-migration -p "test_*.py"
```
