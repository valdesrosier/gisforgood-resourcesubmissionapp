# Deployment plan: catalog schema v6

Schema v6 (`docs/schema/G4G v6.xlsx`) is the first published version of the new catalog schema. It is
published as a **fresh survey, which creates a new hosted feature layer** ([ADR-0006](adr/0006-fresh-v6-layer.md)).
The plan is v6-first: publish, create the views, set up Events and switch the app. Retrofitting the
legacy data is a separate, later step (section 5). The v6 survey and layer are **published** (section 1)
and the Events table exists (section 3); the rest has not been run against live data.
Follow [Deployment order](#deployment-order).

Terminology:
- **v6**: the schema this app and the XLSForm implement.
- **v5**: `docs/schema/G4G v5.xlsx` was only a draft. It was never published, and is kept as the
  reference v6 was derived from (`scripts/xlsform_v5_to_v6.py`).
- **Legacy layer**: the current live layer "GIS 4 Good" (item `521b72274c734fb696ff62ad17d361d6`,
  owner `ocottray_EsriAidDev`, 120 records), with its survey and `_form` view. This plan doesn't
  modify it.

Related decisions: [ADR-0002](adr/0002-geometry-from-country-centroid.md) (location),
[ADR-0004](adr/0004-generic-equals-blank.md) (generic = blank),
[ADR-0005](adr/0005-events-table.md) (Events table), [ADR-0006](adr/0006-fresh-v6-layer.md) (fresh layer).

## 1. Publish the v6 survey and layer

Publish `docs/schema/G4G v6.xlsx` as a **new** survey in Survey123 Connect. Its `form_title` is
"GIS for Good Resource Submission", which names the survey and its items. Survey123 creates the hosted
layer from the form. Every text field length is set in the form (`bind::esri:fieldLength`), so no
field changes are needed after publishing:

| Field | Length |
|---|---|
| `resource_url`, `short_desc_2000`, `thumbnailURL` | 2000 |
| `sdg`, `sptl_analytics_broad_type`, `mission_sector_broad_type` | 2000 |
| `hzrd_type` | 3000 |
| `data_type`, `mission_sector_humanitarian`, `mission_sector_society`, `use_case_assess` | 1000 |
| `event_desc` | 1000 (matches the Events table) |
| `mission_sector_environment`, `mission_sector_health`, `mission_sector_int_dev` | 500 |
| `use_case_broad` and the other `use_case_*`, `resource_format`, `keywords`, `drm_phase` | 500 |
| `event_name`, `resource_name`, `organization`, `region_country` | 255 |
| `glide_number` | 20 |

Every multi-select length holds the longest possible value (every code selected). The app validates
the same lengths (`FIELD_LENGTHS`, generated from the form).

Check after publishing, read-only:
- Point geometry.
- Attachments enabled (the `thumbnail` image question).
- Editor tracking on.
- Field lengths as above.
- `hzrd_rlvnce` / `drm_rlvnce` labels match the v6 `topic_relevance` list.

Keep the source layer **private**. Consumers use the two views.

**Published** (owner `vdesrosier_esriaiddev`, Survey123 Connect 26.2.3). Survey123 named the items
"GIS4Good Resource Submission", not the `form_title` "GIS for Good Resource Submission"; rename the
items in ArcGIS Online if wanted (the app uses URLs, not titles).

| Item | Item ID | URL | Access |
|---|---|---|---|
| Survey (Form) | `2e375c7d13204031887c5915a8b92f19` | `https://survey123.arcgis.com/share/2e375c7d13204031887c5915a8b92f19` | private |
| Source layer | `ec57d39d39c64e7caa66745c9dad64ac` | `https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/service_ae106f138c834db8afc44b2ecf66f667/FeatureServer/0` | private |
| `_form` view | `fcf8cef6f6834351895fe06c419c15fb` | `…/service_ae106f138c834db8afc44b2ecf66f667_form/FeatureServer/0` | private |
| `_results` view | `a96a4cd770fd4fd2bd16a9ea9c418b8e` | `…/service_ae106f138c834db8afc44b2ecf66f667_results/FeatureServer/0` | private |
| `_edit` view | `53cf1fea2a134195ab24e2c94f08bf2c` | `…/service_ae106f138c834db8afc44b2ecf66f667_edit/FeatureServer/0` | private |
| Web map | `00b0a98ba39f40c49af67e403b1d7ef6` | | private |

Post-publish check (read-only):
- Point geometry, WGS84, attachments on, editor tracking on (`CreationDate`, `Creator`, `EditDate`,
  `Editor`). 0 records.
- Every field length matches the form and `FIELD_LENGTHS`, including `event_start_date` and
  `publication_yr` as date fields.
- Every coded-value domain (`resource_type`, `drp_YN`, `event_hzrd_type`, the 258 `region_country`
  labels, `topic_relevance`, `generic_yn`, `priority`, hub visibility and `status`) matches the app's
  code lists.
- Every field the app writes exists on the layer.
- **Extra fields:** the two note questions `evt_found_note` and `evt_new_note` became empty 255-character
  string fields. They are harmless (always blank, the app never writes them). The XLSForm now sets
  `bind::esri:fieldType` to `null` on both, so a fresh publish won't create them. Republishing over this
  layer won't delete them, so ignore or hide them in the catalog view.

## 2. Views on the new layer

| View | Capabilities | Fields | Sharing |
|---|---|---|---|
| `_form` (submission) | **Create only.** No Query, Update or Delete. Geometry required (`enableNullGeometry: false`); the app and Survey123 always send a point | All v6 fields | Private, shared with "GIS for Good Resource Assistant - Submission Access" (`9186adcbd0934f028d64ba258c84501a`) and "GIS for Good Resource Assistant Group". **Not Everyone**: submitters sign in (ADR-0008) |
| `_results` (duplicate check) | **Query only** (Extract turned off) | All v6 fields, including `Creator` / `Editor` | Same as `_form`. The app reads it with the submitter's token |
| `_edit` (edit an existing resource, ADR-0011) | **Query and Update only.** No Create or Delete; no anonymous access | All v6 fields except `Creator`, `Editor`, `CreationDate`, `status`, `thumbnailURL`, `evt_found_note`, `evt_new_note`; attachments on | Same as `_form`. Created by `scripts/edit-view/` |
| Catalog (public, outside this app) | **Query only** | All v6 fields and attachments. Leave out `Creator`, `Editor` (usernames), `evt_found_note` and `evt_new_note` | Everyone, plus the groups Experience Builder and Sal use |

- **Status.** Survey123 created the `_form` view (item `fcf8cef6f6834351895fe06c419c15fb`). It already
  matches the table: capabilities `Create,Editing` (no Query, Update or Delete),
  `enableNullGeometry: false`, point geometry, attachments. The app defaults to it.
- Survey123 also created the `_results` view (item `a96a4cd770fd4fd2bd16a9ea9c418b8e`). Its
  capabilities were changed from Query and Extract to **Query only**. It exposes `Creator` / `Editor`,
  so group members can see who submitted each record; it is never shared with Everyone. The app's
  **duplicate check** reads it (setting `ARCGIS_RESULTS_URL`, section 4): after a scan it lists related
  catalog records (same or similar link, same section of the same website, similar name) and asks the
  contributor to confirm before submitting. A signed-in user who can't read the view gets no check; the
  submission is never blocked.
- The **public catalog view** is the read surface for Experience Builder and Sal. This app doesn't use
  it. It still needs creating (the user creates it); steps below.

### Create the public catalog view (for Experience Builder and Sal)

1. Sign in to ArcGIS Online as the layer owner and open the source layer item
   ("GIS4Good Resource Submission", item `ec57d39d39c64e7caa66745c9dad64ac`).
2. On the **Overview** tab, choose **Create View Layer** → **View layer**.
3. Select the layer `Form_1` and choose **Next**.
4. On the fields step (**Define fields** / **Fields**), clear these four fields and keep all the others:
   `Creator`, `Editor`, `evt_found_note`, `evt_new_note`. Leave the filter empty, so every record
   is included. Choose **Next**.
5. Give it a title such as "GIS for Good Resource Catalog", pick the folder
   ("GIS for Good Resource Hub"), and choose **Create**.
6. On the new view item, open **Settings** → **Feature layer (hosted, view) settings**:
   - Clear **Enable editing**, so the view is Query only (no Create, Update or Delete).
   - Clear **Allow others to export to different formats**.
   - Choose **Save**.
7. Attachments: views inherit them from the source layer, and there is no switch to turn on. Keep them,
   because Experience Builder and Sal read the thumbnails from them.
8. **Share** → **Everyone (public)**, plus the groups that Experience Builder and Sal use.
9. Check it in a private (signed-out) browser window:
   - `<view URL>/0?f=json` shows `"capabilities": "Query"` and `"hasAttachments": true`.
   - The field list has no `Creator`, `Editor`, `evt_found_note` or `evt_new_note`.
   - `<view URL>/0/query?where=1=1&returnCountOnly=true&f=json` returns a count, not an error.
10. Record the view's item ID and URL in section 4 (the Experience Builder, Sal and web map rows).

If the fields step doesn't appear when creating the view, hide the fields afterward: open the view item
→ **Visualization** tab → **Define view** (or **Set view definition**) → **Fields**, clear the four
fields, then **Save**.

Other notes:
- If a future survey has no `_form` view, create it from the layer item ("Create view layer") and set
  the survey's submission URL to the view: XLSForm `settings` → `submission_url`, then republish.
- The app's best-effort `thumbnailURL` patch is an update. On a Create-only view it is skipped. The
  attachment itself is the thumbnail ExB and Sal read.
- v6 has no contact fields, so neither view exposes contact details.

## 3. Events table

A new hosted table, created by `scripts/events-table/create_events_table.py`
(see `scripts/events-table/README.md`). There is one row per disaster event, identified by its
`GlobalID` ([ADR-0005](adr/0005-events-table.md)). The GLIDE number is optional: many events have none.
When it is filled in it never repeats; the app checks the table before it adds an event, because a
unique index would also reject a second blank value.

| Field | Type |
|---|---|
| `GlobalID` | event key |
| `glide_number` | string 20, optional, non-unique index `glide_number_idx`; never repeated when filled in (app-enforced) |
| `hzrd_type` | string 50, `hzrd_type` coded-value domain |
| `event_name` | string 255, required by the app, non-unique index `event_name_idx` |
| `event_start_date` | date, optional |
| `event_desc` | string 1000, optional |
| `country_iso3` | string 3 |
| editor tracking | `CreationDate`, `Creator`, `EditDate`, `Editor` |

Capabilities: Create, Query, Update (no Delete).

**Names.** The table was first published as `G4G_Events` (with `G4G_Events_public`). It was recreated
empty as `DRP_Events` and `DRP_Events_public` with the same schema, indexes, capabilities and sharing,
and the old items were deleted. The only row in the old table was a test event.

How the app avoids duplicate events (it runs just before adding a new one):
- Same GLIDE number as a registered event: the registered event is used. A GLIDE number is never
  registered twice.
- No GLIDE number, and the same name (ignoring case, accents and punctuation), hazard and start date
  (or no date on either side) as a registered event: the registered event is used.
- Otherwise the row is added. The resource keeps a denormalized copy of the event (GLIDE number when
  there is one, name, hazard, start date, description). The resource layer has no event key field;
  match a resource to its event by GLIDE number, or by name and start date when there is no GLIDE.

**Created** (owner `vdesrosier_esriaiddev`, folder "GIS for Good Resource Hub"):
- `DRP_Events` (private, item `a22cd6cb05ed447da0bca2b452ee7797`):
  `https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/DRP_Events/FeatureServer/0`
- `DRP_Events_public` (Query-only view shared with everyone, item `1119a58cb1c447b78b7ed58d329d0492`):
  `https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/DRP_Events_public/FeatureServer/0`

Both items, and the `G4G_AIFeedback` table (ADR-0007), are shared with "GIS for Good Resource Assistant
Group" (`f73fe4a832f34e458f89c4b8fa0093e9`); `DRP_Events_public` is also shared with Everyone.
`DRP_Events` and `G4G_AIFeedback` are also shared with "GIS for Good Resource Assistant - Submission
Access" (`9186adcbd0934f028d64ba258c84501a`, ADR-0008), so its members can read and add events and
save corrections.

Remaining:
- Add every submitter to the Submission Access group. Don't share the editable table with Everyone;
  anonymous reads go through `DRP_Events_public`.
- The app uses the `DRP_Events` table by default (`ARCGIS_EVENTS_URL` default in `gcapps.json` and
  `DEFAULT_EVENTS_URL` in `frontend/src/config.ts`), so nothing needs to be entered in the GC Apps
  Dashboard. Set `ARCGIS_EVENTS_URL` only to use a different table. The app writes to it.
- The v6 XLSForm reads from `DRP_Events_public`, because `pulldata("@layer")` only reads and the public
  view needs no editing rights.

**Survey123 gap.** Survey123 reads events with `pulldata("@layer")`, but it can't add a row to a second
table. When a Survey123 contributor enters a new GLIDE number, the event fields are stored only on
the resource record. Survey123 also looks events up only by GLIDE number, so an event without one is
always entered as new. Close the gap with either:
- a Survey123 webhook (Power Automate or Make) on the v6 survey that adds the Events row when the
  event isn't found (by GLIDE number, else by name, hazard and start date, as the app does); or
- a periodic admin task: list resource events (GLIDE number, else name and start date) that aren't in
  Events and add them from the denormalized fields.

The app always adds the Events row before writing the resource.

## 4. Point the app and consumers at v6

The v6 URLs and item IDs (section 1):

| Consumer | Setting | New value |
|---|---|---|
| This app: submission | GC Apps Dashboard `ARCGIS_LAYER_URL` (`layerUrl` in `frontend/public/_config.js` for local dev) | Nothing to set: defaults to the `_form` view `https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/service_ae106f138c834db8afc44b2ecf66f667_form/FeatureServer/0` (`gcapps.json` default and `DEFAULT_LAYER_URL` in `frontend/src/config.ts`) |
| This app: Events | `ARCGIS_EVENTS_URL` | Nothing to set: defaults to `DRP_Events/FeatureServer/0` |
| This app: duplicate check | `ARCGIS_RESULTS_URL` (`resultsUrl` in `_config.js`) | Nothing to set: defaults to the `_results` view `https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/service_ae106f138c834db8afc44b2ecf66f667_results/FeatureServer/0`, read with the submitter's token through the Submission Access group (section 2) |
| This app: learning (ADR-0007) | `ARCGIS_FEEDBACK_URL` (`feedbackUrl` in `_config.js`) | Nothing to set: defaults to `G4G_AIFeedback/FeatureServer/0` (item `9ea9c47a45684a81b6b5fc893905c1e5`, `scripts/feedback-table/`) |
| This app: editing (ADR-0011) | `ARCGIS_EDIT_URL` (`editUrl` in `_config.js`) | Nothing to set: defaults to the `_edit` view `https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/service_ae106f138c834db8afc44b2ecf66f667_edit/FeatureServer/0` (item `53cf1fea2a134195ab24e2c94f08bf2c`, `scripts/edit-view/`) |
| This app: OAuth | `ARCGIS_CLIENT_ID`, redirect URI | Unchanged |
| Survey123 | Survey share link | `https://survey123.arcgis.com/share/2e375c7d13204031887c5915a8b92f19` |
| Pages that link to the survey | Hub pages, "Submit a resource" buttons and emails | v6 share link (above) |
| Experience Builder | Data source (Data panel → replace data source); every list, filter, query and search widget on it; popups | v6 catalog view item (not created yet, section 2) |
| Sal ("Ask Sal") | Catalog layer URL and item ID, field list, attachment URL base | v6 catalog view `/0` (not created yet) |
| Web maps and dashboards | Any map or dashboard that shows the catalog | v6 catalog view item (not created yet) |
| Webhooks and automations | Survey123 webhook or Power Automate flow (for example the Events sync, section 3) | v6 survey `2e375c7d13204031887c5915a8b92f19` |

The app writes v6 fields only, so `ARCGIS_LAYER_URL` must point at the v6 `_form` view. If the
dashboard still holds the legacy `_form` URL, clear it (the default applies) or set it to the v6 URL.

### Experience Builder and Sal filters

- **Generic = blank (ADR-0004).** A value filter such as `hzrd_type LIKE '%flood%'` doesn't match
  generic resources. To include them, add the gate explicitly:
  - Hazards: `hzrd_type LIKE '%flood%' OR hzrd_rlvnce = 'all'`
  - DRM: `drm_phase LIKE '%response%' OR drm_rlvnce = 'all'`
  - Use cases: `use_case_assess LIKE '%assess_damage%' OR use_case_generic = 'yes'`
  - Sectors: `mission_sector_humanitarian LIKE '%wash%' OR mission_sector_generic = 'yes'`

  Sal can pull truly generic resources with the gate alone.
- **Filters:** `resource_format`, the use-case group, `drm_phase`, `drp_YN`, `event_hzrd_type`,
  `glide_number`, `priority` (sort featured first), the SDGs, spatial analytics, data type and the
  mission sectors.
- **Code matching.** Because values are comma-joined, filter with `LIKE '%code%'` and beware codes that
  contain other codes, for example `health` within `mental_health`.
- **Region points.** Region values get a representative centroid (ADR-0002). Global stays at 0,0.
- **Labels.** Use the v6 choice labels, for example the `topic_relevance` labels.
- **Links.** Use GlobalID for saved links or Sal citations.

## Deployment order

1. Events and AI feedback tables: created and shared with "GIS for Good Resource Assistant Group" and
   the Submission Access group (section 3). The app defaults to both. Without access, events can't be
   looked up or added, and corrections are neither saved nor used.
2. Publish the v6 XLSForm as a new survey. Check the new layer (section 1). Keep it private.
   **Done**: published and checked.
3. Views (section 2): **`_form` and `_results` done** (created by Survey123; `_results` set to Query
   only; both shared with the Submission Access group). The public catalog view for Experience Builder
   and Sal is still to create; the app doesn't need it.
4. Republish the v6 XLSForm over the existing survey in Survey123 Connect. **Done**: the event lookup
   reads `DRP_Events_public`. Form-only: no layer change.
5. Build the Experience Builder and Sal filters against the v6 catalog view, in a copy or draft of
   the app if possible (section 4).
6. **Go live:**
   - Add submitters to the Submission Access group. The v6 survey, `_form` and `_results` are already
     shared with it; don't share them with Everyone (submitters sign in, ADR-0008).
   - Deploy the v6 app by merging to `main`: **every push to `main` deploys to production**
     (`.github/workflows/deploy-gc-apps.yml`). It writes to the v6 `_form` view by default; clear any
     legacy `ARCGIS_LAYER_URL` or `ARCGIS_CATALOG_URL` in the dashboard.
   - Switch Experience Builder, Sal and the survey links (section 4).
7. **Later:** retrofit the legacy data when its export is supplied (section 5).

## 5. Later: retrofit legacy data

The user will supply an export of the legacy layer (records and thumbnail attachments). The records are
then loaded into the v6 layer with the code mapping below. Rules:

- **The retrofit must not add fields to the v6 schema.** Legacy-only values with no v6 field are not
  carried. These include the contact fields (`contact_name`, `contact_email`), `short_desc` (the
  255-character description; `short_desc_2000` is carried), `existing_url`, `duplicate_warn`, the
  original object ID, creation date and creator.
- Load into the v6 **source layer**, not the views. The editor-tracking fields record the load time
  and user. GlobalIDs can be kept with `edit_features(adds=…, use_global_ids=True)` if the layer
  reports `supportsApplyEditsWithGlobalIds: true`.
- Add each thumbnail as an attachment with the keyword `thumbnail` (as Survey123 does).
- Steps: map with the rules below into a review spreadsheet, run an LLM pass for new required fields and
  the **review** rows (through the app's `/api/extract`), have a person review the spreadsheet, load,
  then verify counts and attachments read-only. `scripts/legacy-migration/migrate_legacy.py` does this
  (`review`, then `load`, which writes only with `--apply` after approval); see its
  [README](../scripts/legacy-migration/README.md). It can read the legacy layer directly (read-only) or
  an export.
- The legacy survey, layer and views are closed and retired separately. This plan doesn't change them.

### Code mapping (reference)

Where a rule says **review**, the retrofit proposes a value (rule-based or LLM-assisted) and uses it only
after a person approves it. Fields not listed (name, URL, `short_desc_2000`, organization, publication
date, `public_YN`, `status`, hub visibility, SDGs, spatial analytics, data type, `thumbnailURL`) carry
over unchanged. Record counts come from a read-only query of the legacy layer.

Legacy fields with no v6 counterpart, besides those listed above:

| Field | v6 replacement |
|---|---|
| `service_type` | None; `data_type` is no longer gated by resource type |
| `sdg_rlvnce`, `sptl_analytics_rlvnce` | None: blank = none applies |
| `dev_prgrm_rlvnce`, `dev_prgrm_cycle` | The use-case group |
| `mission_sector_rlvnce` | `mission_sector_generic` |
| `hum_sector_rlvnce`, `mission_sector_hum_input` | `mission_sector_humanitarian` |
| `drm_broad_type`, `risk_type`, `preparedness_type`, `response_type`, `recovery_type` | `drm_phase` and the use cases |

#### Capabilities

| Old | New | Records |
|---|---|---|
| `analytics_ai` | `analytics,ai` | 34 |

Review: `ai` applies only when the resource uses machine learning. Rather than writing both for all
34, the LLM pass can propose dropping `ai`.

#### Information management phase

| Old | New | Records |
|---|---|---|
| `collaboration_engagement` | removed (drop the code) | 53 |

#### Mission sector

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

#### Hazards and DRM gates

In live data, `none` never has values and `all` always holds every code, so the mapping is direct:

| Old gate | New gate | Values |
|---|---|---|
| `all` | `all` | Blank `hzrd_type` / `drm_phase` (generic = blank, ADR-0004) |
| `select_own` | `select_own` | Keep (`hzrd_type`) or derive (`drm_phase`, below) |
| `none` | `none` | Blank |
| blank (47 records each) | `none` | Blank. **Review** optional: these were never asked; the LLM pass can propose a gate |

#### DRM → `drm_phase` (for `drm_rlvnce = select_own`)

| Old `drm_broad_type` | New `drm_phase` |
|---|---|
| `risk_mitigation` | `understand_risk` if `risk_type` has any of `assess_hazards`, `assess_exposure`, `predict_impact`, `monitor_hazards`; `mitigate_risk` if it has `identify_mitigation` or `risk_education`; both if both; `understand_risk` if `risk_type` is blank |
| `preparedness` | `preparedness` |
| `response` | `response` |
| `recovery` | `recovery` |

#### Use cases (new group, derived)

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

#### Other fields

| Field | Rule |
|---|---|
| `region_country` | `Relevant to several countries in North America` → `Relevant to several countries in Northern America` (1 record). All other live values exist in v6. 44 records have no `region_country`: LLM pass, **review** |
| geometry | Country records keep their legacy point. Region records (6, all at 0,0) get the region centroid: Africa → (17.49, 7.45), Northern America → (-100, 48.37), and so on (`docs/schema/media/region_country_centroids.csv`). Global stays at 0,0 |
| `sdg_rlvnce = all`, `sptl_analytics_rlvnce = all` | No gate in v6. Keep the values (every code, as written by the legacy form), or **review** to blank them. Blank = none applies |
| `drp_YN` | `no`. **Review** records with `drpHub_visibility = yes` or `hzrd_rlvnce = select_own` for a GLIDE number |
| `resource_format` | LLM pass (required, new) |
| `keywords` | LLM pass |
| `priority`, hub visibility | Leave as is (blank by default) |
| `publication_yr` | Already a date. No change |

## Open questions

- `analytics_ai` → `analytics,ai` for all 34 legacy records, or LLM review of `ai`?
- Legacy `sdg_rlvnce = all` / `sptl_analytics_rlvnce = all` (every code written): keep the values or blank them?
- Legacy mission sector records with no values (8, including 2 `none`): generic `yes`, or review?
- The use-case and health/conservation mappings above are proposals to review with the catalog owner.
- Survey123 new events: webhook or periodic admin sync?
- The v6 survey, layer and Events table are owned by `vdesrosier_esriaiddev`. Transfer them to a
  shared admin account before go-live?
