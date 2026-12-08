# GIS for Good — Resource Submission App

Internal staff paste a resource URL; the app auto-drafts the catalog form fields from the page,
the user reviews/edits, then submits **directly to the ArcGIS hosted feature layer** that backs the
existing Survey123 form. The app follows catalog schema **v6** (`docs/schema/G4G v6.xlsx`). v6 is published as a fresh survey
and layer, and the v5 records are copied into it; see `docs/migration-v6.md` and ADR-0006.

- **Front end:** React 18 + Vite + TypeScript. ArcGIS OAuth 2.0 sign-in gate (`@arcgis/core`,
  `OAuthInfo` + `IdentityManager`). No map. Writes are **client-side** with the signed-in user's token.
- **Backend:** Node 20 service (`/api/extract`, `/api/screenshot`) — no ArcGIS credentials.
- **Hosting:** GC Apps service App, with same-origin SPA and `/api/*` routes.

## Layer facts

- **v6 layer (target):** published from the v6 XLSForm as a new survey. The source layer is private;
  its URLs and item IDs are recorded in `docs/migration-v6.md` section 6 once published.
  - **Write target:** the `_form` view `/0`, Create only, geometry required, no anonymous Query
    (`ARCGIS_LAYER_URL`).
  - **Public catalog view** (read surface for ExB and the "Ask Sal" chat shell): Query only.
- **v5 layer (being retired; verified against the live service):**
  - `…/service_d9e8f948b8464845a273e610041bcd4e_form/FeatureServer/0`: submission view, `Create,Editing`.
  - `…/service_d9e8f948b8464845a273e610041bcd4e/FeatureServer/0`: the hosted **source layer** itself,
    not a view. It is shared with Everyone and used as the catalog. It still exposes the contact
    fields (migration plan section 1).
- Text field lengths come from the XLSForm (`bind::esri:fieldLength`). The app checks them before
  writing (`FIELD_LENGTHS`).
- Multi-selects are stored as **comma-joined codes, no spaces** (e.g. `sdg_1,sdg_11`).
- **Generic = blank values plus a stored gate** (`use_case_generic`, `mission_sector_generic`,
  `hzrd_rlvnce`, `drm_rlvnce`); see ADR-0004.
- `region_country` stores the **label** (country name or region value); geometry is its centroid
  (ADR-0002).
- DRP resources carry a **GLIDE number** and denormalized event fields; events live in a separate
  **Events table** (ADR-0005, created by `scripts/events-table/`).
- No contact fields: `contact_name` / `contact_email` are removed in v6.
- Thumbnails are consumed as **feature attachments** by both ExB and Sal.

See `CONTEXT.md` (glossary) and `docs/adr/` (decisions).

## Structure

```
shared/     canonical domain model (codes, encoders, gates, conditionals, countries, GLIDE, validation)
            *.generated.ts come from docs/schema/G4G v6.xlsx via scripts/gen_codes.py
frontend/   React SPA (auth gate + review form + client-side submit); tests in frontend/tests
api/        HTTP server and handlers: extract (OpenAI) + screenshot (ScreenshotOne)
docs/       ADRs, XLSForm schemas (docs/schema), v6 migration plan
scripts/    XLSForm and code generators, Events table creation script
```

## Local dev

```bash
# frontend
cd frontend && npm install && npm run dev
# tests (shared logic)
cd frontend && npm test
# production-shaped service (after building frontend and api)
HOST=127.0.0.1 PORT=3000 node api/dist/api/server.js
```

## Configuration

Browser configuration is declared in `gcapps.json` and managed in the GC Apps Dashboard:
`ARCGIS_CLIENT_ID`, `ARCGIS_PORTAL_URL`, `ARCGIS_LAYER_URL` (the `_form` view `/0`), and
`ARCGIS_EVENTS_URL` (the Events table `/0`; while blank, DRP submissions are blocked). These
values are non-secret and are served to the browser by `/_config.js` with `Cache-Control: no-store`.

Backend values declared by `gcapps.json`, entered in the GC Apps Dashboard:
`OPENAI_API_KEY`, `OPENAI_MODEL`, `SCREENSHOTONE_ACCESS_KEY`, `SCREENSHOTONE_SIGNING_SECRET` (optional).

The `/extract` function targets the **OpenAI platform** by default. For a native **Azure OpenAI**
resource, set `AZURE_OPENAI_ENDPOINT` (for example, `https://<resource>.openai.azure.com`),
`AZURE_OPENAI_DEPLOYMENT`, and `AZURE_OPENAI_API_VERSION` (defaults to `2024-10-21`). For an
OpenAI-compatible gateway, set `AZURE_OPENAI_ENDPOINT` to its API base URL or full chat-completions URL
(for example, `https://<gateway>/openai/v1` or `https://<gateway>/openai/v1/chat/completions`); requests
use the `api-key` header and `OPENAI_MODEL`. In either mode, `OPENAI_API_KEY` carries the provider key.

The GitHub workflow builds the complete Artifact and deploys it with `apfister/gc-apps-deploy@v1`.
After the first Deployment, enter browser/backend settings and write-only secrets in the GC Apps Dashboard.

## Setup reminders

- Register the deployed app URL as the **OAuth redirect URI** on the OAuth app item.
- Ensure the v6 `_form` view is **Create only** and shared like the v5 `_form` view (Everyone, plus
  "GIS for Good Shared" and "GIS For Good Resources"). Keep the source layer private, and the catalog
  view **Query only**.
- Share the Events table (Create, Query, Update) the same way as the `_form` view: the
  "GIS for Good Shared" and "GIS For Good Resources" groups, or the whole organization.
