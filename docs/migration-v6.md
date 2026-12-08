# Migration plan: catalog schema v6

Schema v6 (`docs/schema/G4G v6.xlsx`) is published as a **fresh survey, which creates a new hosted
feature layer** ([ADR-0006](adr/0006-fresh-v6-layer.md)). The v5 layer is not altered in place. Its 120
records are copied into the new layer with the code mapping below, and the v5 layer is retired after
every consumer has switched. **Nothing here has been run against live data**, except the Events
table (section 3). Follow [Deployment order](#deployment-order).

Related decisions: [ADR-0002](adr/0002-geometry-from-country-centroid.md) (location),
[ADR-0004](adr/0004-generic-equals-blank.md) (generic = blank),
[ADR-0005](adr/0005-events-table.md) (Events table), [ADR-0006](adr/0006-fresh-v6-layer.md) (fresh layer).

## 0. Current v5 items (source)

| Item | ID | URL (`…/rest/services/…`) | Sharing |
|---|---|---|---|
| GIS 4 Good (hosted **source layer**, used as the public catalog) | `521b72274c734fb696ff62ad17d361d6` | `service_d9e8f948b8464845a273e610041bcd4e/FeatureServer/0` | Everyone, plus "GIS4Good Resource Hub", "GIS for Good Shared" and "GIS For Good Resources". Capabilities Create, Query, Update |
| GIS 4 Good_form (submission view) | `5d5b4203e58a451f91af85854da8893c` | `service_d9e8f948b8464845a273e610041bcd4e_form/FeatureServer/0` | Everyone, plus "GIS for Good Shared" and "GIS For Good Resources" |

Owner: `ocottray_EsriAidDev`. Counts below come from read-only queries: 120 records (114 `active`,
6 `archived`), and 118 thumbnail attachments (one per feature, keyword `thumbnail`).

> The v5 "catalog view" is the source layer itself, not a view. That is why the contact fields can't be
> removed with a view field list (section 1).

## 1. Urgent, now: hide contacts on the v5 layer

`contact_name` and `contact_email` can be queried anonymously on the v5 source layer. Don't wait for
cut-over. Pick one option:

- **A (fastest):** export the layer to a private file geodatabase as a backup, then calculate both fields
  to null on the v5 layer. The copy (section 5) doesn't need them, because v6 has no contact fields.
- **B:** create a Query-only public view on the v5 layer without the contact fields. Point
  Experience Builder and Sal at it, then unshare the source layer from Everyone.

A is one edit and needs no consumer changes. Either way, keep the backup private.

## 2. New layer (published from the v6 XLSForm)

Publish `docs/schema/G4G v6.xlsx` as a **new** survey in Survey123 Connect. Its `form_title` is still
"GIS 4 Good Oli" (from v5): rename it, for example to "GIS for Good Catalog v6", so the new items
are easy to tell apart. Survey123 creates the hosted layer from the form. Every text field length is
set in the form (`bind::esri:fieldLength`), so no field changes are needed after publishing:

| Field | Length | v5 length (longest value today) |
|---|---|---|
| `resource_url` | 2000 | 255 (120) |
| `short_desc_2000` | 2000 | 2000 (777) |
| `thumbnailURL` | 2000 | 2000 (empty) |
| `data_type` | 1000 | 255 (135) |
| `mission_sector_humanitarian`, `mission_sector_society` | 1000 | 255 (164, 238) |
| `mission_sector_environment`, `mission_sector_health`, `mission_sector_int_dev` | 500 | 255 (82, 30, 44) |
| `hzrd_type` | 3000 | 3000 (292) |
| `sdg`, `sptl_analytics_broad_type`, `mission_sector_broad_type` | 2000 | 2000 |
| `use_case_assess` | 1000 | new |
| `use_case_broad` and the other `use_case_*`, `resource_format`, `keywords`, `drm_phase` | 500 | new |
| `event_desc` | 1000 | new (matches the Events table) |
| `event_name`, `resource_name`, `organization`, `region_country` | 255 | 255 |
| `glide_number` | 20 | new |
| `legacy_creator` | 128 | new |

Every multi-select length holds the longest possible value (every code selected). The app validates
the same lengths (`FIELD_LENGTHS`, generated from the form).

The form adds three hidden **provenance** fields, blank for new submissions: `legacy_objectid`
(integer), `legacy_created` (date) and `legacy_creator` (string 128). See section 5.

v5 fields that are **not** in the new layer:

| Field | Reason |
|---|---|
| `contact_name`, `contact_email` | Removed for security |
| `short_desc` | Legacy 255-character description. All 120 records also have `short_desc_2000` |
| `existing_url`, `duplicate_warn` | Empty in all 120 records |
| `service_type` | Removed; `data_type` is no longer gated by resource type |
| `sdg_rlvnce`, `sptl_analytics_rlvnce` | No gate in v6: blank = none applies |
| `dev_prgrm_rlvnce`, `dev_prgrm_cycle` | Replaced by the use-case group |
| `mission_sector_rlvnce` | Replaced by `mission_sector_generic` |
| `hum_sector_rlvnce`, `mission_sector_hum_input` | Merged into `mission_sector_humanitarian` |
| `drm_broad_type`, `risk_type`, `preparedness_type`, `response_type`, `recovery_type` | Replaced by `drm_phase` and the use cases |

Check after publishing, read-only:
- Point geometry.
- Attachments enabled (the `thumbnail` image question).
- Editor tracking on.
- `supportsApplyEditsWithGlobalIds: true`.
- Field lengths as above.
- `hzrd_rlvnce` / `drm_rlvnce` labels match the v6 `topic_relevance` list.

Keep the source layer **private**. Consumers use the two views.

## 2a. Views on the new layer

| View | Capabilities | Fields | Sharing |
|---|---|---|---|
| `_form` (submission) | **Create only.** No Query, Update or Delete. Geometry required (`enableNullGeometry: false`); the app and Survey123 always send a point | All v6 fields except `legacy_*` | Same as the v5 `_form`: Everyone, plus "GIS for Good Shared" and "GIS For Good Resources" |
| Catalog (public) | **Query only** | All v6 fields and attachments. Leave out `legacy_objectid`, `legacy_creator`, `Creator` and `Editor` (usernames); keep `legacy_created` for date sorting | Everyone, plus the groups Experience Builder and Sal use |

- If Survey123 already created a `_form` view when you set the survey's sharing options, reuse it. Check
  its capabilities match the table.
- Otherwise, create it from the layer item ("Create view layer"). Set the survey's submission URL to the
  view: XLSForm `settings` → `submission_url`, then republish.
- The app's best-effort `thumbnailURL` patch is an update. On a Create-only view it is skipped, as it is
  today on the v5 `_form` view. The attachment itself is the thumbnail ExB and Sal read.
- Contact fields don't exist in v6, so they never reach either view.

## 3. Events table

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
  `pulldata("@layer")` only reads.
- The Events table is independent of the resource layer, so the switch to the new layer doesn't affect it.

**Survey123 gap.** Survey123 reads events with `pulldata("@layer")`, but it can't add a row to a second
table. When a Survey123 contributor enters a new GLIDE number, the event fields are stored only on
the resource record. Close the gap with either:
- a Survey123 webhook (Power Automate or Make) on the **new** survey that adds the Events row when
  `glide_number` isn't found; or
- a periodic admin task: list resource `glide_number` values that aren't in Events and add them from the
  denormalized fields.

The app always adds the Events row before writing the resource.

## 4. Record mapping (old → new codes)

These rules are applied to each v5 record as it is copied into the new layer. Where a rule says
**review**, the copy script proposes a value (rule-based or LLM-assisted) and uses it only after a
person approves it. Fields not listed (name, URL, `short_desc_2000`, organization, publication date,
`public_YN`, `status`, hub visibility, SDGs, spatial analytics, data type, `thumbnailURL`) copy unchanged.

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
| geometry | Country records keep their v5 point. Region records (6, all at 0,0) get the region centroid: Africa → (17.49, 7.45), Northern America → (-100, 48.37), and so on (`docs/schema/media/region_country_centroids.csv`). Global stays at 0,0 |
| `sdg_rlvnce = all`, `sptl_analytics_rlvnce = all` | No gate in v6. Keep the values (every code, as written by v5), or **review** to blank them. Blank = none applies |
| `drp_YN` | `no`. **Review** records with `drpHub_visibility = yes` or `hzrd_rlvnce = select_own` for a GLIDE number |
| `resource_format` | LLM pass (required, new) |
| `keywords` | LLM pass |
| `priority`, hub visibility | Leave as is (blank by default) |
| `publication_yr` | Already a date. No change |

## 5. Copy script outline (not written, not run)

The script follows the pattern of `scripts/events-table/create_events_table.py`: ArcGIS API for Python,
`--pro` or interactive sign-in, `--dry-run` by default. It reads from the v5 layer and writes only to
the new **source layer**, not to the views.

1. **Read and back up.** Sign in as the v5 owner or an admin, because the v5 `_form` view can't be
   queried. Read every record from the v5 source layer, with geometry and `globalid`, `objectid`,
   `CreationDate` and `Creator`. Download each attachment. Save a private JSON and attachment backup.
   Leave the contact fields out of the backup if option A in section 1 already exported them.
2. **Map.** Apply section 4 and write a CSV of proposed values: one row per record, one column per v6
   field, plus a `review` flag.
3. **LLM pass (optional).** Cover the review rows and the new required fields (`resource_format`,
   `keywords`, use cases, health and conservation sub-sectors). Send the name, URL, description and the
   v6 choice definitions (reuse `SYSTEM_PROMPT` from `api/extract`), and write the suggestions into the CSV.
4. **Review.** A person reviews the CSV.
5. **`--apply`.** Add the features to the new source layer:
   - Call `edit_features(adds=…, use_global_ids=True)` in batches of 50, so each record keeps its v5
     GlobalID. Check that the layer reports `supportsApplyEditsWithGlobalIds: true`.
   - Set the provenance fields: `legacy_objectid` = v5 `objectid`, `legacy_created` = v5 `CreationDate`,
     `legacy_creator` = v5 `Creator`. Editor tracking stamps `CreationDate`, `Creator`, `EditDate` and
     `Editor` with the copy time and user, and they can't be set while tracking is on.
   - Check every add result, and keep a map from v5 object ID to new object ID.
6. **Attachments.** For each copied record, add its v5 thumbnail to the new feature, with the same file
   name and the keyword `thumbnail` (REST `addAttachment` `keywords`, as Survey123 sets it).
   118 of the 120 records have one. `thumbnailURL` is empty on every v5 record, so nothing needs rewriting.
7. **Verify, read-only.** Check:
   - 120 features and 118 attachments.
   - Every v5 GlobalID is present.
   - Region geometry.
   - Spot-check 10 records field by field against the CSV.
8. **Rerun.** The new layer isn't live until cut-over. If anything is wrong, delete all its features
   and rerun. Freeze v5 submissions (close the v5 survey) before the final run, so no record is missed.

## 6. Switching references at cut-over

Every reference to the v5 layer, views and survey must move to the new items. The new URLs and item IDs
only exist after publishing; record them here.

| Consumer | Setting | Old (v5) | New (v6) |
|---|---|---|---|
| This app: submission | GC Apps Dashboard `ARCGIS_LAYER_URL`; `gcapps.json` default; `frontend/.env.example` `VITE_LAYER_URL` | `…/service_d9e8f948b8464845a273e610041bcd4e_form/FeatureServer/0` | new `_form` view `/0` |
| This app: Events | `ARCGIS_EVENTS_URL` | — | `G4G_Events/FeatureServer/0` (no change at cut-over) |
| This app: catalog | — | The app doesn't read the catalog | — |
| This app: OAuth | `ARCGIS_CLIENT_ID`, redirect URI | — | Unchanged |
| Survey123 | Survey item and share link (`survey123.arcgis.com/share/<form item id>`) | v5 survey | New survey; close the v5 survey |
| Pages that link to the survey | Hub pages, "Submit a resource" buttons and emails | v5 share link | New share link |
| Experience Builder | Data source (Data panel → replace data source); every list, filter, query and search widget on it; popups | item `521b72274c734fb696ff62ad17d361d6` | new catalog view item |
| Sal ("Ask Sal") | Catalog layer URL and item ID, field list, attachment URL base | `…/service_d9e8f948b8464845a273e610041bcd4e/FeatureServer/0` | new catalog view `/0` |
| Web maps, dashboards and groups | Any map or dashboard that contains the v5 layer; the four groups it is shared with | items `521b…`, `5d5b…` | new view items |
| Webhooks and automations | Any Survey123 webhook or Power Automate flow on the v5 survey (including the Events sync, section 3) | v5 survey | new survey |

### Experience Builder and Sal changes

Field names change as well as URLs, so after replacing the data source:

- **Generic = blank (ADR-0004).** A value filter such as `hzrd_type LIKE '%flood%'` no longer matches
  generic resources. To include them, add the gate explicitly:
  - Hazards: `hzrd_type LIKE '%flood%' OR hzrd_rlvnce = 'all'`
  - DRM: `drm_phase LIKE '%response%' OR drm_rlvnce = 'all'`
  - Use cases: `use_case_assess LIKE '%assess_damage%' OR use_case_generic = 'yes'`
  - Sectors: `mission_sector_humanitarian LIKE '%wash%' OR mission_sector_generic = 'yes'`

  Sal can pull truly generic resources with the gate alone.
- **Renamed or removed filters.** Rebuild filters on `drm_broad_type` and the risk, preparedness,
  response and recovery subsets on `drm_phase` and the use-case fields. Remove filters on
  `dev_prgrm_cycle`, `service_type`, `mission_sector_hum_input` and the dropped `*_rlvnce` fields.
  Replace `environment` with `conservation_environment` and `analytics_ai` with `analytics` / `ai`.
- **New filters:** `resource_format`, the use-case group, `drm_phase`, `drp_YN`, `event_hzrd_type`,
  `glide_number`, `priority` (sort featured first).
- **Code matching.** Because values are comma-joined, filter with `LIKE '%code%'` and beware codes that
  contain other codes, for example `health` within `mental_health`.
- **Dates.** `CreationDate` is the copy date for all 120 copied records. For "recently added" sorting,
  use `legacy_created` with a fallback to `CreationDate`, for example the Arcade
  `DefaultValue($feature.legacy_created, $feature.CreationDate)` where the widget supports expressions.
- **Object IDs.** They change. Use GlobalID, which is preserved, for any saved links or Sal citations.
- **Contacts.** Not in v6. Remove `contact_name` / `contact_email` from popups, lists and Sal's field list.
- **Region points.** Region records move from 0,0 to the region centroid.
- **Labels.** Use the v6 choice labels, for example the `topic_relevance` labels and the fixed `sdg_13`
  label.

## 7. Retire the v5 layer

After every consumer in section 6 has switched and has been checked:

1. Close the v5 survey to new submissions (if not already closed for the final copy).
2. Unshare the v5 `_form` view and the v5 source layer from Everyone and from all groups.
3. Watch for broken consumers for an agreed period. A private, unshared layer can be reshared if
   something was missed.
4. Move the v5 survey, source layer and `_form` view to an archive folder, or delete them. Before
   deleting, keep the private backup from section 5 (with contact fields only if you are allowed to retain them).

Until step 2, the v5 source layer is public. That is why the contacts must be hidden now (section 1).

## Deployment order

1. **Now:** hide the contact fields on the v5 layer (section 1).
2. Events table: created (section 3). Share it and set `ARCGIS_EVENTS_URL`.
3. Publish the v6 XLSForm as a new survey. Check the new layer (section 2). Keep it private.
4. Create the `_form` and catalog views (section 2a). Don't share the `_form` view or the survey yet.
5. Copy the records: dry run, review, apply, verify (sections 4 and 5).
6. Rebuild the Experience Builder and Sal filters against the new catalog view, in a copy or draft of
   the app if possible.
7. **Cut-over:**
   - Close the v5 survey and rerun the copy for any records added since step 5.
   - Share the new survey and the `_form` view.
   - Set `ARCGIS_LAYER_URL` to the new `_form` view and deploy the v6 app.
   - Switch Experience Builder, Sal and the survey links (section 6).
8. Retire the v5 layer (section 7).

The v6 app writes v6 fields, so it must not point at the v5 `_form` view. Deploy it with the new
`ARCGIS_LAYER_URL` at step 7, not before.

## Open questions

- Contacts on the v5 layer now: option A (null them after a private backup) or option B (new view,
  then unshare)?
- `analytics_ai` → `analytics,ai` for all 34 records, or LLM review of `ai`?
- Old `sdg_rlvnce = all` / `sptl_analytics_rlvnce = all` (every code written): keep the values or blank them?
- Mission sector records with no values (8, including 2 `none`): generic `yes`, or review?
- The use-case and health/conservation mappings above are proposals to review with the catalog owner.
- Survey123 new events: webhook or periodic admin sync?
- Who owns the new survey and layer? The v5 items are owned by `ocottray_EsriAidDev`; the Events table
  by `vdesrosier_esriaiddev`.
