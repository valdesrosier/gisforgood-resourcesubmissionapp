# Migration plan: catalog schema v6

This plan moves the live GIS for Good catalog layer and its existing records to schema v6
(`docs/schema/G4G v6.xlsx`). **Nothing here has been run against live data.** Every change below is
for a catalog administrator to make, in the order given in [Deployment order](#deployment-order).

Layer: `service_d9e8f948b8464845a273e610041bcd4e` (hosted feature layer), with two views:
- `_form`: the submission view (write target for Survey123 and the app)
- no suffix: the catalog view (public read surface for Experience Builder and Sal)

Counts below come from a read-only query of the catalog view (120 records: 114 `active`, 6 `archived`).

Related decisions: [ADR-0002](adr/0002-geometry-from-country-centroid.md) (location),
[ADR-0004](adr/0004-generic-equals-blank.md) (generic = blank),
[ADR-0005](adr/0005-events-table.md) (Events table).

## 1. Layer field changes

Multi-selects stay comma-joined codes with no spaces. In views, a field added to the layer is not
shown automatically: add each new field to the `_form` view (editable) and the catalog view (read-only)
field lists, as listed in the "Catalog view" column.

### Fields to add

| Field | Type / length | Domain | Catalog view | Notes |
|---|---|---|---|---|
| `drp_YN` | string 255 | `yes_no` | yes | Required in v6 |
| `glide_number` | string 20 | — | yes | DRP only. `XX-YYYY-NNNNNN-ISO` |
| `event_hzrd_type` | string 50 | `hzrd_type` codes | yes | Denormalized copy of the Events row |
| `event_name` | string 255 | — | yes | Denormalized |
| `event_start_date` | date | — | yes | Denormalized |
| `event_desc` | string 1000 | — | yes | Denormalized |
| `resource_format` | string 500 | — | yes | Required multi-select |
| `keywords` | string 500 | — | yes | Free text, `, `-separated. Hidden in Survey123 and filled by the app's extraction step |
| `use_case_generic` | string 255 | `yes_no` | yes | Stored gate (ADR-0004) |
| `use_case_broad` | string 500 | — | yes | |
| `use_case_describe` | string 500 | — | yes | |
| `use_case_monitor` | string 500 | — | yes | |
| `use_case_assess` | string 1000 | — | yes | |
| `use_case_plan` | string 500 | — | yes | |
| `use_case_act` | string 500 | — | yes | |
| `use_case_engage` | string 500 | — | yes | |
| `mission_sector_generic` | string 255 | `yes_no` | yes | Stored gate, replaces `mission_sector_rlvnce` |
| `drm_phase` | string 500 | — | yes | Replaces `drm_broad_type` and the four DRM subsets |
| `priority` | string 255 | `featured`, `standard`, `general` | yes | Optional, blank by default |

The sector subsets, hub visibility fields, `thumbnailURL`, `hzrd_type`, `sdg`,
`sptl_analytics_broad_type`, `info_mgmnt_phase` and `capabilities` already exist.

### Fields to lengthen

v6 allows longer values than these live fields hold. Writes longer than the live length fail at the
service, so widen these fields before deploying the v6 app or form.

| Field | Live | v6 |
|---|---|---|
| `data_type` | 255 | 1000 |
| `mission_sector_humanitarian` | 255 | 1000 |
| `mission_sector_society` | 255 | 1000 |
| `mission_sector_environment` | 255 | 500 |
| `mission_sector_health` | 255 | 500 |
| `mission_sector_int_dev` | 255 | 500 |

ArcGIS Online can't increase the length of an existing field in the item UI
([Esri KB 000030606](https://support.esri.com/en-us/knowledge-base/how-to-increase-the-character-length-of-a-text-field-in-000030606)).
Field names are referenced by Survey123, the app, Experience Builder and Sal, so keep the same name:

1. Add `<field>_tmp` at the new length and calculate it from `<field>`.
2. Remove `<field>` from both views, then delete it from the layer.
3. Add `<field>` again at the new length, calculate it from `<field>_tmp`, and add it back to both views.
4. Delete `<field>_tmp`.

Do this on a copy of the layer first. Alternatively, ask whether v6 should keep these at 255
(see [Open questions](#open-questions)).

### Fields to drop

Remove each field from both views first, then delete it from the layer after the backfill has read it.

| Field | Reason |
|---|---|
| `contact_name`, `contact_email` | Removed for security. Remove them from the catalog view **first**, as soon as possible: the view is anonymously queryable |
| `service_type` | Removed; `data_type` is no longer gated by resource type |
| `sdg_rlvnce`, `sptl_analytics_rlvnce` | No gate in v6: blank = none applies |
| `dev_prgrm_rlvnce`, `dev_prgrm_cycle` | Replaced by the use-case group |
| `mission_sector_rlvnce` | Replaced by `mission_sector_generic` |
| `hum_sector_rlvnce`, `mission_sector_hum_input` | Merged into `mission_sector_humanitarian` |
| `drm_broad_type`, `risk_type`, `preparedness_type`, `response_type`, `recovery_type` | Replaced by `drm_phase` and the use cases |

Keep `hzrd_rlvnce` and `drm_rlvnce` (stored gates, ADR-0004), `status`, `existing_url`,
`duplicate_warn` and the editor-tracking fields.

### Domains

- `hzrd_rlvnce`, `drm_rlvnce`: keep `none,all,select_own`. Update the coded-value labels to match the
  v6 `topic_relevance` list: `all` = "Generic: cross-cutting and applicable to all of the below".
- Hub visibility: keep `yes,no`. Blank is now allowed and is the default.

## 2. Events table

A new hosted table, created by `scripts/events-table/create_events_table.py`
(see `scripts/events-table/README.md`). There is one row per GLIDE number, with a unique index on
`glide_number`.

| Field | Type |
|---|---|
| `glide_number` | string 20, required, unique |
| `hzrd_type` | string 50, `hzrd_type` coded-value domain |
| `event_name` | string 255 |
| `event_start_date` | date |
| `event_desc` | string 1000 |
| `country_iso3` | string 3 |
| editor tracking | `CreationDate`, `Creator`, `EditDate`, `Editor` |

Capabilities: Create, Query, Update (no Delete).

**Created** (owner `vdesrosier_esriaiddev`, folder "GIS for Good Resource Hub"):
- `G4G_Events` (private, item `48ccb35f6d224073ba025923a8965aff`):
  `https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/G4G_Events/FeatureServer/0`
- `G4G_Events_public` (Query-only view shared with everyone, item `21107c43bb8749a984d26452ddbda3a1`):
  `https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/G4G_Events_public/FeatureServer/0`

Remaining:
- Share `G4G_Events` so submitters can look up and add events. There is no dedicated contributors
  group. The `_form` view is shared with Everyone plus "GIS for Good Shared"
  (`bc83dc2736c548aa91b03fe1bfabacc0`) and "GIS For Good Resources" (`eb6b95d5fa284190882798ce2f6b90c6`).
  Share the table with those two groups, or with the organization. Don't share the editable table with
  Everyone; anonymous reads go through `G4G_Events_public`.
- Set `ARCGIS_EVENTS_URL` in the GC Apps Dashboard to the `G4G_Events` table URL. The app writes to it.
- The v6 XLSForm reads from `G4G_Events_public`, because the Survey123 form is shared with Everyone and
  `pulldata("@layer")` only reads. Publish it once the layer fields exist.

**Survey123 gap.** Survey123 reads events with `pulldata("@layer")`, but it can't add a row to a second
table. When a Survey123 contributor enters a new GLIDE number, the event fields are stored only on
the resource record. Close the gap with either:
- a Survey123 webhook (Power Automate or Make) that adds the Events row when `glide_number` isn't found; or
- a periodic admin task: list resource `glide_number` values that aren't in Events and add them from the
  denormalized fields.

The app always adds the Events row before writing the resource.

## 3. Record backfill (old → new codes)

Rules are applied per record. Where a rule says **review**, the backfill script proposes a value
(rule-based or LLM-assisted) and writes it only after a person approves it.

### Capabilities

| Old | New | Records |
|---|---|---|
| `analytics_ai` | `analytics,ai` | 34 |

Review: `ai` applies only when the resource uses machine learning. Rather than writing both for all
34, the LLM pass can propose dropping `ai`.

### Information management phase

| Old | New | Records |
|---|---|---|
| `collaboration_engagement` | removed (drop the code) | 53 |

### Mission sector

| Old | New |
|---|---|
| `mission_sector_rlvnce = all` | `mission_sector_generic = yes`; blank `mission_sector_broad_type` and all sector subsets (6 records) |
| `mission_sector_rlvnce = select_own`, or blank with values | `mission_sector_generic = no`; keep values (106 records) |
| `mission_sector_rlvnce = none`, or any record without values | **review** (8 records): v6 has no "not relevant" option |
| `mission_sector_broad_type`: `environment` | `conservation_environment` (40 records) |
| `mission_sector_hum_input` | union into `mission_sector_humanitarian` (10 records) |
| `hum_sector_rlvnce = all` | **review** (1 record): v6 has no per-sector generic; pick the humanitarian subset values |

v6 sub-sector codes that no longer exist:

| Old field: code | New | Records |
|---|---|---|
| `mission_sector_environment`: `conservation` | **review**: `biodiversity_species` and/or `protected_areas` (default `biodiversity_species`) | 30 |
| `mission_sector_environment`: `agriculture_fishing_forestry` | `mission_sector_int_dev`: `agriculture_rural`; add `int_dev` to `mission_sector_broad_type` | 12 |
| `mission_sector_health`: `health` | **review**: pick v6 health sub-sectors (the subset is required when `health` is selected) | 26 |

All other live sub-sector codes exist in v6 unchanged.

### Hazards and DRM gates

In live data, `none` never has values and `all` always holds every code, so the mapping is direct:

| Old gate | New gate | Values |
|---|---|---|
| `all` | `all` | Blank `hzrd_type` / `drm_phase` (generic = blank, ADR-0004) |
| `select_own` | `select_own` | Keep (`hzrd_type`) or derive (`drm_phase`, below) |
| `none` | `none` | Blank |
| blank (47 records each) | `none` | Blank. **Review** optional: these were never asked; the LLM pass can propose a gate |

### DRM → `drm_phase` (for `drm_rlvnce = select_own`)

| Old `drm_broad_type` | New `drm_phase` |
|---|---|
| `risk_mitigation` | `understand_risk` if `risk_type` has any of `assess_hazards`, `assess_exposure`, `predict_impact`, `monitor_hazards`; `mitigate_risk` if it has `identify_mitigation` or `risk_education`; both if both; `understand_risk` if `risk_type` is blank |
| `preparedness` | `preparedness` |
| `response` | `response` |
| `recovery` | `recovery` |

### Use cases (new group, derived)

Use cases are new, so most records need the LLM pass. Seed them from the old DRM subsets and the
development programme cycle, then review.

| Old field: code | New use case (subset field) |
|---|---|
| `risk_type`: `assess_hazards` | `assess_hazard` (assess) |
| `risk_type`: `assess_exposure` | `assess_exposure_vulnerability` (assess) |
| `risk_type`: `predict_impact` | `predict_impact` (assess) |
| `risk_type`: `identify_mitigation` | `identify_mitigation` (plan) |
| `risk_type`: `risk_education` | `raise_awareness` (engage) |
| `risk_type`: `monitor_hazards` | `monitor_hazard_conditions` (monitor) |
| `preparedness_type`: `forecast_hazard_events` | `monitor_hazard_conditions` (monitor) |
| `preparedness_type`: `warning`, `alert` | `issue_alerts` (act) |
| `preparedness_type`: `design_response`, `emergency_prep` | `design_intervention` (plan) |
| `preparedness_type`: `mobilise_resources` | `allocate_resources` (plan) |
| `response_type`: `situational_awareness` | `coordinate_actors` (act), **review** |
| `response_type`: `assess_needs` | `assess_needs` (assess) |
| `response_type`: `assess_damage` | `assess_damage` (assess) |
| `response_type`: `assign_resources` | `dispatch_resources` (act) |
| `response_type`: `monitor_resources` | `monitor_operations` (monitor) |
| `response_type`: `register_responders` | `coordinate_actors` (act) |
| `response_type`: `register_people` | `register_people_assets` (act) |
| `recovery_type`: `build_resilience` | `identify_mitigation` (plan) |
| `recovery_type`: `monitor_progress` | `monitor_progress` (monitor) |
| `recovery_type`: `reconstruction` | `design_intervention` (plan) |
| `recovery_type`: `debris` | `manage_service_delivery` (act) |
| `dev_prgrm_cycle`: `understand_situation` | `map_area_profile` (describe) |
| `dev_prgrm_cycle`: `define_gaps` | `assess_needs` (assess) |
| `dev_prgrm_cycle`: `design_program` | `design_intervention` (plan) |
| `dev_prgrm_cycle`: `monitor_implementation` | `monitor_progress` (monitor) |
| `dev_prgrm_cycle`: `evaluate_impact` | `evaluate_outcomes` (assess) |

Then:
- `use_case_broad` = the clusters (`describe`, `monitor`, `assess`, `plan`, `act`, `engage`) that
  have at least one subset value.
- `use_case_generic`: `no` when any use case was derived. When `dev_prgrm_rlvnce = all` (13 records),
  **review** a proposed `yes` (then blank all use-case fields). Records with nothing derived go to the LLM
  pass.

### Other fields

| Field | Rule |
|---|---|
| `region_country` | `Relevant to several countries in North America` → `Relevant to several countries in Northern America` (1 record). All other live values exist in v6 |
| geometry | Recalculate for region values (6 records, all at 0,0): Africa → (17.49, 7.45), Northern America → (-100, 48.37), and so on (`docs/schema/media/region_country_centroids.csv`). Global stays at 0,0 |
| `sdg_rlvnce = all`, `sptl_analytics_rlvnce = all` | No gate in v6. Keep the values (every code, as written by v5), or **review** to blank them. Blank = none applies |
| `drp_YN` | `no`. **Review** records with `drpHub_visibility = yes` or `hzrd_rlvnce = select_own` for a GLIDE number |
| `resource_format` | LLM pass (required, new) |
| `keywords` | LLM pass |
| `priority`, hub visibility | Leave as is (blank by default) |
| `publication_yr` | Already a date. No change |

## 4. Backfill script outline (not written, not run)

The script follows the pattern of `create_events_table.py`: ArcGIS API for Python, interactive sign-in,
`--dry-run` by default.

1. Read every record from the layer (the admin owner's view, not the anonymous view), including the
   fields being dropped. Save a JSON backup.
2. Apply the deterministic rules in section 3. Write a CSV of proposed values with one column per field and
   a `review` flag.
3. Optional LLM pass for review rows and the new required fields (`resource_format`, `keywords`, use
   cases, health and conservation sub-sectors): send the resource name, URL, description and the v6
   choice definitions (reuse `SYSTEM_PROMPT` from `api/extract`). Write the suggestions into the CSV.
4. A person reviews the CSV.
5. `--apply`: `edit_features(updates=…)` in batches of 50 keyed by `objectid`, with per-feature result checks
   and a read-back of a sample. Geometry is updated only for region rows.
6. After a successful apply: drop the old fields (section 1).

## 5. Experience Builder and Sal

- **Generic = blank (ADR-0004).** A value filter such as `hzrd_type LIKE '%flood%'` no longer matches
  generic resources. To include them, add the gate explicitly:
  - Hazards: `hzrd_type LIKE '%flood%' OR hzrd_rlvnce = 'all'`
  - DRM: `drm_phase LIKE '%response%' OR drm_rlvnce = 'all'`
  - Use cases: `use_case_assess LIKE '%assess_damage%' OR use_case_generic = 'yes'`
  - Sectors: `mission_sector_humanitarian LIKE '%wash%' OR mission_sector_generic = 'yes'`
  
  Sal can pull truly generic resources with the gate alone.
- **Renamed or removed filters.** Rebuild filters on `drm_broad_type` and the risk, preparedness,
  response and recovery subsets on `drm_phase` and the use-case fields. Remove filters on `dev_prgrm_cycle`,
  `service_type`, `mission_sector_hum_input` and the `*_rlvnce` fields being dropped.
  Replace `environment` with `conservation_environment` and `analytics_ai` with `analytics` / `ai`.
- **New filters:** `resource_format`, the use-case group, `drm_phase`, `drp_YN`, `event_hzrd_type`,
  `glide_number`, `priority` (sort featured first).
- **Code matching.** Because values are comma-joined, filter with `LIKE '%code%'` and beware codes that
  contain other codes, e.g. `health` within `mental_health`.
- **Contacts.** Remove `contact_name` / `contact_email` from popups, lists and Sal's field list.
- **Region points.** Region records move from 0,0 to the region centroid, so they appear on maps in
  their region.
- **Labels.** Update the ExB and Sal display labels to the v6 choice labels, e.g. the `topic_relevance`
  labels and the `sdg_13` label typo fix.

## Deployment order

1. Remove `contact_name` and `contact_email` from the catalog view (urgent, independent).
2. Events table: created (section 2). Share it with contributors and set `ARCGIS_EVENTS_URL`.
3. Add the new fields and widen the short fields on the layer. Expose them on both views.
4. Deploy the v6 app and publish the v6 Survey123 form (same layer).
5. Run the backfill: dry run, review, apply.
6. Update the Experience Builder and Sal filters.
7. Drop the old fields from the views, then from the layer.

Before step 4 the v6 app's writes fail, because the new fields don't exist yet.

## Open questions

- Widen the six short fields (section 1) or cap v6 at 255 characters?
- `analytics_ai` → `analytics,ai` for all 34 records, or LLM review of `ai`?
- Old `sdg_rlvnce = all` / `sptl_analytics_rlvnce = all` (every code written): keep the values or blank them?
- Mission sector records with no values (8, including 2 `none`): generic `yes`, or review?
- The use-case and health/conservation mappings above are proposals to review with the catalog owner.
- Survey123 new events: webhook or periodic admin sync?
