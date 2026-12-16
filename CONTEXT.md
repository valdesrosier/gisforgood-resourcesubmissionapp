# CONTEXT — GIS for Good Resource Submission

Glossary of the domain language for this project. Vocabulary only — no implementation detail.
When code or issues name a concept, use the term as defined here.

## Core entities

- **Resource** — an external web page (story, tool, training, or operational service) that a
  contributor wants listed in the GIS for Good library. Identified by its **resource URL**.
- **Contributor** — a signed-in ArcGIS user in the submission access group, permitted to submit
  resources. Signing in is required; there is no anonymous submission (no ownership-based access control).
- **Catalog** — the collection of published resources, backed by one hosted feature layer.

## The views (same underlying layer)

- **Submission view** — the `…_form` feature layer view. The **write target**; what Survey123 and
  this app create features in. Requires a geometry; not anonymously queryable.
- **Results view** — the `…_results` feature layer view. Query only, readable by contributors through
  group sharing. This app reads it for the **duplicate check**.
- **Edit view** — the `…_edit` feature layer view. Query and Update only (no Create, no Delete). This
  app reads and updates one existing resource through it when a contributor **edits** it.
- **Catalog view** — a Query-only feature layer view. The **public read surface** consumed by the
  Experience Builder app and the "Ask Sal" chat shell. Anonymously queryable; not used by this app.

## Field-model vocabulary

- **Broad type** — a top-level multi-select that names which themed groups apply to a resource
  (`use_case_broad`, `mission_sector_broad_type`). Selecting a broad-type code reveals its **subset**.
- **Subset** — the detailed multi-select scoped by a broad type (e.g. the humanitarian subset lives in
  `mission_sector_humanitarian`; the "assess" use cases live in `use_case_assess`).
- **Generic** — a resource that is about a whole group in general (e.g. any hazard), as opposed to one
  **applicable to several values**. A generic resource stores **blank values plus a gate** saying it is
  generic, so it never appears in a specific value filter.
- **Gate** — the stored field recording generic vs specific for a group: `use_case_generic` and
  `mission_sector_generic` (`yes` = generic, `no` = specific), and the **relevance gates** `hzrd_rlvnce`
  and `drm_rlvnce` (`none` = not relevant, `all` = generic, `select_own` = specific values). Groups
  without a gate (SDGs, spatial analytics, data type, IM phase) use blank to mean none applies.
- **Controlled vocabulary** — a fixed list of **codes** a field accepts, each with a label and a
  **definition**. Some are enforced by the layer as coded-value domains; many multi-selects are plain
  text and must be validated by the app.
- **Region / Country** — `region_country` holds a **label**: a country name, the value
  `"Global or relevant to several regions"`, or a region value such as
  `"Relevant to several countries in Africa"`. The feature's **geometry** is the country or region
  centroid (the origin `{0,0}` for global/unmatched).
- **Thumbnail** — the resource's preview image, stored as a feature **attachment** (authoritative;
  read by ExB and Sal). A `thumbnailURL` attribute also exists and is set best-effort. Required.
- **Keywords** — free-text search terms proposed by the extraction step and editable in review.
- **Draft** — the field values proposed by the extraction step before the contributor reviews them.
  Everything a draft proposes is editable; nothing is written until the contributor confirms.
- **Batch** (bulk import) — up to 50 links pasted or uploaded together. Each link is checked, scanned
  into a draft and then reviewed and submitted on its own; there is no "approve all" (ADR-0009).
- **Dead link** — a batch link that doesn't exist (no DNS, 404/410 or a "page not found" page). It is
  flagged before any AI work. A site that refuses the check (403, 429, 5xx) is not a dead link.
- **Bot-protected site** — a site whose bot management (Akamai, Cloudflare, AWS WAF…) refuses the
  server's fetch. The scan reads it through a real browser, and if that is challenged too, the
  submitter uploads screenshots of the page or pastes its text (ADR-0010).
- **Legacy record** — a record of the retired "GIS 4 Good" layer, moved to v6 only through the
  reviewed migration spreadsheet (`scripts/legacy-migration/`).

## Disaster Response Program

- **DRP resource** — a resource produced for, or used by, the Disaster Response Program for one
  specific disaster **event** (`drp_YN = yes`).
- **GLIDE number** — the global identifier of a disaster event, `XX-YYYY-NNNNNN-ISO`
  (e.g. `EQ-2023-000015-TUR`). Optional: many events have none. At most one per DRP resource, and
  never registered for two events.
- **Event** — a disaster recorded once in the **Events table** (keyed by GlobalID) with its name,
  hazard type, optional GLIDE number, start date and description. The resource keeps a denormalized
  copy.
- **Related resource** — an existing catalog record that may describe the same resource as a new
  submission (same or similar link, same section of the same website, similar name). Shown as a
  warning after the scan; the contributor confirms before submitting, or edits the related resource.
- **Edit** (of an existing resource) — a contributor changes a resource already in the catalog. Its
  **locked tags** (keywords and multi-select values already on it) can't be removed, only added to;
  single answers and Hub settings can change. Saved live (ADR-0011).
- **Correction** (feedback) — how a submitter who ticked "Learn from my changes" changed the AI draft,
  with their explanation, stored in the **Feedback table** (`G4G_AIFeedback`). Later scans of similar
  resources use a few corrections as guidance (ADR-0007).

## Status & visibility

- **Status** — lifecycle of a catalog entry (`pending`, `active`, `archived`, `toEdit`, `deprecated`).
  New submissions are created `active`.
- **Priority** — optional editorial weight: `featured`, `standard`, `general`. Blank by default.
- **Hub visibility flags** — the `*Hub_visibility` fields controlling which downstream hubs surface a
  resource. Optional and blank by default; DRP resources always get `drpHub_visibility = yes`.
