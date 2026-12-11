# G4G Feedback table

"Learn from my changes" (ADR-0007): submitters who opt in save how they corrected the AI draft; later
extractions use a few relevant corrections as guidance.

**Created** (owner `vdesrosier_esriaiddev`, folder "GIS for Good Resource Hub"):
`G4G_Feedback`, private, item `e789be97530c48659365edd049285513`:
`https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/G4G_Feedback/FeatureServer/0`.
The app uses it by default (`ARCGIS_FEEDBACK_URL`).

| Field | Type | Notes |
|---|---|---|
| `resource_url` | text 2048 | Submitted link |
| `resource_domain` | text 255 | Registrable domain, e.g. `gichd.org` (indexed; ranks corrections) |
| `item_type` | text 100 | ArcGIS item type, e.g. `Dashboard` (indexed) |
| `resource_name` | text 255 | Submitted name |
| `resource_globalid`, `resource_objectid` | text 38, integer | The resource record written |
| `changed_fields` | text 1000 | Comma-separated AI-drafted fields the submitter changed |
| `explanation` | text 2000 | Submitter's note (required when opting in) |
| `diff_json` | text 16000 | `{"field": {"ai": …, "final": …}}` for each changed field |
| `CreationDate`, `Creator`, … | editor tracking | Date and username (the app never reads `Creator`/`Editor`) |

Capabilities: Create, Query. Submitters can't update or delete rows; the owner or an administrator can.

## Scripts

```powershell
# Print the definition (no sign-in)
python create_feedback_table.py --dry-run
# Create it (aborts if the name exists); share with groups by id
python create_feedback_table.py --pro --folder "GIS for Good Resource Hub" [--group <id> --group <id>]
# Summarize corrections to tune the prompt rules in api/extract/index.ts
python summarize_feedback.py --pro [--since 2026-01-01]
```

Run with ArcGIS Pro's Python (`arcgispro-py3`) for `--pro`.

## Sharing

The table is private and shared with no groups, like `G4G_Events` today. Before go-live, share it
with the same groups as the `_form` view and `G4G_Events` ("GIS for Good Shared" and "GIS For Good
Resources"), so submitters can save and read corrections. Never share it with Everyone.
