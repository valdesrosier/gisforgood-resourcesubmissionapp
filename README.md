# GIS for Good — Resource Submission App

Internal staff paste a resource URL; the app auto-drafts the catalog form fields from the page,
the user reviews/edits, then submits **directly to the ArcGIS hosted feature layer** that backs the
"GIS for Good Resource Submission" Survey123 form. The app follows catalog schema **v6**
(`docs/schema/G4G v6.xlsx`), published as a fresh survey and layer; see `docs/migration-v6.md` and
ADR-0006. (`G4G v5.xlsx` is the unpublished draft v6 was derived from.)

- **Front end:** React 18 + Vite + TypeScript. ArcGIS OAuth 2.0 sign-in gate (`@arcgis/core`,
  `OAuthInfo` + `IdentityManager`). No map. Writes are **client-side** with the signed-in user's token.
- **Backend:** Node 20 service (`/api/extract`, `/api/screenshot`, `/api/linkcheck`) — no ArcGIS credentials.
- **Hosting:** GC Apps service App, with same-origin SPA and `/api/*` routes.

## Layer facts

- **v6 layer:** "GIS4Good Resource Submission" (item `ec57d39d39c64e7caa66745c9dad64ac`), published from
  the v6 XLSForm as a new survey. The source layer is private. URLs and item IDs are in
  `docs/migration-v6.md` section 4.
  - **Write target:** the `_form` view `/0` (item `fcf8cef6f6834351895fe06c419c15fb`), Create only,
    geometry required, no anonymous Query (`ARCGIS_LAYER_URL`, which defaults to it).
  - **Duplicate-check source:** the `_results` view `/0` (item `a96a4cd770fd4fd2bd16a9ea9c418b8e`),
    Query only, read with the submitter's token (`ARCGIS_RESULTS_URL`, which defaults to it).
  - **Edit target:** the `_edit` view `/0` (item `53cf1fea2a134195ab24e2c94f08bf2c`), Query and Update
    only, no Create or Delete (`ARCGIS_EDIT_URL`, which defaults to it; ADR-0011,
    `scripts/edit-view/`).
  - Submitters must **sign in**. `_form`, `_results`, `_edit`, the survey, `DRP_Events` and `G4G_AIFeedback` are
    private and shared with the "GIS for Good Resource Assistant - Submission Access" group (ADR-0008).
  - The public catalog view (the read surface for ExB and the "Ask Sal" chat shell) is outside this app.
- Text field lengths come from the XLSForm (`bind::esri:fieldLength`). The app checks them before
  writing (`FIELD_LENGTHS`).
- Multi-selects are stored as **comma-joined codes, no spaces** (e.g. `sdg_1,sdg_11`).
- **Generic = blank values plus a stored gate** (`use_case_generic`, `mission_sector_generic`,
  `hzrd_rlvnce`, `drm_rlvnce`); see ADR-0004.
- `region_country` stores the **label** (country name or region value); geometry is its centroid
  (ADR-0002).
- DRP resources carry denormalized event fields (name, hazard, optional **GLIDE number**, start date,
  description); events live in a separate **Events table** keyed by GlobalID (ADR-0005, created by
  `scripts/events-table/`). The GLIDE number is optional and never registered twice; the app checks
  before adding an event.
- After a scan, the app lists **related catalog records** (same or similar link, same section of the
  same website, similar name) and asks the contributor to confirm before submitting. It is a warning,
  not a block.
- **Edit an existing resource** (ADR-0011): each related record (and each duplicate in a bulk row) has a
  "View / edit this resource" button. It opens the record in the review form; the AI doesn't run. Tags
  (keywords and every multi-select) are **add-only**: existing values are locked. Single answers (name,
  date, description, type, priority...) are editable, and Hub settings can be set or cleared. Changes are
  live on save, re-merged with the live record; if someone else changed the same field meanwhile, nothing
  is saved until the contributor checks it. The thumbnail is kept; nothing is written to `G4G_AIFeedback`.
- **Learn from my changes** (opt-in, ADR-0007): a submitter can tick a box at the bottom of the review
  form and explain what the AI got wrong. The correction is saved to the private `G4G_AIFeedback` table
  (`scripts/feedback-table/`), and later scans of similar resources (same website, then same ArcGIS item
  type, then most recent) get a few corrections as prompt guidance. Usernames never reach the model; a
  feedback failure never blocks a submission.
- No contact fields: `contact_name` / `contact_email` are removed in v6.
- Thumbnails are consumed as **feature attachments** by both ExB and Sal.

## Bulk import

Group members can import up to **50 resources** at a time ("Bulk import up to 50 resources" on the
start screen; ADR-0009). Paste links one per line, or upload the Excel or CSV template
(`frontend/public/bulk-import-template.*`: `url` required; `name`, `notes`, `drp`, `glide` optional).
The app drops duplicate links within the batch and checks each link with `/api/linkcheck`, so dead or
made-up links (common in AI-generated lists) are flagged before any AI work. It also flags links already
in the catalog (`_results`). It then scans two rows at a time through `/api/extract`. Every row is
reviewed and submitted one by one in the normal review form; there is no "approve all". The queue is
kept in the browser (IndexedDB), so a refresh or sign-out doesn't lose a batch. The XLSX reader uses
`fflate` (no SheetJS).

## Bot-protected pages

Some sites (esri.com and fema.gov on Akamai, ifrc.org on Cloudflare, ReliefWeb and HDX on AWS WAF)
refuse the server's direct fetch. The link check reports them as **"site blocks automated checks"**, not
dead. `/api/extract` then reads the page through a real browser (ScreenshotOne `format=markdown`;
about 9–17 s, one extra render, and challenged renders aren't charged). If the browser is challenged too, the app
offers two choices (single entry and each bulk row): **"Upload a screenshot of the page"** (up to 4
PNG/JPG/WebP images, uploaded, dropped or pasted with Ctrl+V; the AI drafts from the images) or **"Paste the
page text"**. Screenshots are used for that draft only and never stored in the catalog, unless no thumbnail
was captured and the submitter picks one with "Use as thumbnail". We
don't solve CAPTCHAs or use proxy unlockers. See ADR-0010.

The one-time migration of the legacy "GIS 4 Good" catalog is a script, not the app page:
`scripts/legacy-migration/` (read-only review spreadsheet first; the load writes only with `--apply`
after approval). See its README.

See `CONTEXT.md` (glossary) and `docs/adr/` (decisions).

## Structure

```
shared/     canonical domain model (codes, encoders, gates, conditionals, countries, GLIDE, validation)
            *.generated.ts come from docs/schema/G4G v6.xlsx via scripts/gen_codes.py
frontend/   React SPA (auth gate + review form + client-side submit); tests in frontend/tests
api/        HTTP server and handlers: extract (OpenAI, with ArcGIS item context), screenshot (ScreenshotOne),
            linkcheck (bulk import pre-check)
docs/       ADRs, XLSForm schemas (docs/schema), v6 migration plan
scripts/    XLSForm and code generators, Events and Feedback table scripts, feedback summary,
            legacy catalog migration (scripts/legacy-migration)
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

To test sign-in and real submissions locally, copy `frontend/dist` to `api/dist/public`, put the backend
secrets (`OPENAI_API_KEY`, `AZURE_OPENAI_*`, `SCREENSHOTONE_*`) in the gitignored `.env.local` at the
repository root, and serve on a port registered as an OAuth redirect URI (`http://localhost:7071`):

```bash
HOST=127.0.0.1 PORT=7071 ARCGIS_CLIENT_ID=<client id> ARCGIS_PORTAL_URL=https://esriaiddev.maps.arcgis.com \
  node --env-file-if-exists=.env.local api/dist/api/server.js
```

## Configuration

Browser configuration is declared in `gcapps.json` and managed in the GC Apps Dashboard:
`ARCGIS_CLIENT_ID`, `ARCGIS_PORTAL_URL`, `ARCGIS_LAYER_URL` (the `_form` view `/0`; defaults to the
v6 `_form` view), and
`ARCGIS_EVENTS_URL` (the Events table `/0`; defaults to the `DRP_Events` table), and
`ARCGIS_RESULTS_URL` (the layer the duplicate check reads with the submitter's token; defaults to the v6
`_results` view, shared with the submission group. If a submitter can't read it, the check is skipped),
and `ARCGIS_FEEDBACK_URL` (the "Learn from my changes" table `/0`;
defaults to the `G4G_AIFeedback` table), and `ARCGIS_EDIT_URL` (the update-only `_edit` view `/0` used
to edit existing resources; defaults to it). Set a URL only to use a different view or table. These
values are non-secret and are served to the browser by `/_config.js` with `Cache-Control: no-store`.

Backend values declared by `gcapps.json`, entered in the GC Apps Dashboard:
`OPENAI_API_KEY`, `OPENAI_MODEL`, `SCREENSHOTONE_ACCESS_KEY`, `SCREENSHOTONE_SIGNING_SECRET` (optional).

The `/extract` function targets the **OpenAI platform** by default. For **Azure OpenAI**, either a
native resource or an Azure API Management (APIM) gateway in front of one, set `AZURE_OPENAI_ENDPOINT`
(for example, `https://<resource>.openai.azure.com` or
`https://ist-apim-aoai.azure-api.net/load-balancing/gpt-5.2`), `AZURE_OPENAI_DEPLOYMENT` (for example,
`gpt-5.2`), and `AZURE_OPENAI_API_VERSION` (defaults to `2024-10-21`). Requests go to
`{endpoint}/openai/deployments/{deployment}/chat/completions?api-version=...` with the `api-key` header,
which carries the APIM subscription key for a gateway. For an OpenAI-compatible gateway, set
`AZURE_OPENAI_ENDPOINT` to a base URL ending in `/v1` or a full chat-completions URL (for example,
`https://<gateway>/openai/v1` or `https://<gateway>/openai/v1/chat/completions`); requests then use
the `api-key` header and `OPENAI_MODEL`, with no api-version. In every mode, `OPENAI_API_KEY` carries
the provider key. The routing rule is in `api/extract/llmTarget.ts`.

The GitHub workflow (`.github/workflows/deploy-gc-apps.yml`) builds the complete Artifact and deploys it
with `apfister/gc-apps-deploy@v1`. **Every push to `main` (including a PR merge) deploys to production**,
so merge only when a release is intended. GC Apps validates `gcapps.json` on deploy: each secret/setting
`description` must be at most 200 bytes (`frontend/tests/gcappsManifest.test.ts` enforces this).
After the first Deployment, enter browser/backend settings and write-only secrets in the GC Apps Dashboard.

## ArcGIS items (Dashboards, Experience Builder, StoryMaps, Instant Apps, Hub)

ArcGIS apps are JavaScript shells whose HTML holds almost no text, so extraction also reads the item from
the ArcGIS sharing REST API (`shared/arcgisItem.ts`):

- **Recognized URLs:** ArcGIS Online item and app URLs on `www.arcgis.com`, `<org>.maps.arcgis.com`,
  `storymaps.arcgis.com`, `experience.arcgis.com` and Hub hosts, for example `/apps/dashboards/<id>`
  (and `#/<id>`), `/experience/<id>`, `/apps/experiencebuilder/experience/?id=`, `/stories/<id>`,
  `/collections/<id>`, `/apps/instant/*?appid=`, `/apps/webappviewer/?id=`, `/apps/mapviewer/?webmap=`,
  `/apps/View/index.html?appid=`, `/home/item.html?id=`, `/home/webmap/viewer.html?webmap=`, and Hub
  `/datasets|maps|apps|documents/<id>` paths. A Hub site home page, including one on a custom domain, is
  resolved to its site item through the Hub domain registry (`hub.arcgis.com/utilities/domains/<host>`).
  **ArcGIS Enterprise** portals on their own domains are recognized over https by their app, home or
  sharing paths behind an optional web adaptor, for example
  `https://geoportal.un.org/arcgis/apps/storymaps/stories/<id>`, `/portal/home/item.html?id=` or
  `/portal/apps/dashboards/<id>`; the item is read from that portal's `<web adaptor>/sharing/rest`.
- **What is read:** the item (title, type, summary, description, tags, credits, license, dates, owner,
  thumbnail); for app and map types, the display text in `/data` (widget, page and section titles and
  text, StoryMap text blocks); and, one level deep, up to 6 referenced items (maps, layers, embedded apps)
  with the layer titles of up to 3 web maps. This becomes an "ArcGIS item context" block in the prompt;
  `resource_format` always includes the format implied by the item type, and an empty `publication_yr`
  falls back to the item's last-modified date.
- **Access:** the API reads **public** items anonymously, only over https, from `*.arcgis.com` sharing and
  Hub-registry URLs and from item, `/data` and thumbnail URLs under any portal's sharing API (the same
  SSRF, size and timeout limits apply). For **non-public** ArcGIS Online items, the browser reads them
  with the signed-in user's token (sent only to `*.arcgis.com`, in the `X-Esri-Authorization` header) and
  posts the compact item context to `/api/extract`. The token never reaches the API, and it is never sent
  to an Enterprise portal, so only public Enterprise items are read.
- **Thumbnail:** the item thumbnail is preferred, even over an early page screenshot; ScreenshotOne is the
  fallback. (A screenshot of a StoryMap often catches its loading screen.)
- **Not covered:** non-public Enterprise items, `arcg.is` short links, and items in organizations whose
  subscription is disabled. These fall back to page text only. A page with almost no readable text (a
  JavaScript shell with no item behind it) is reported as unreadable, so the submitter can upload a
  screenshot or paste the text, and an AI draft that comes back empty is flagged on the review form.

## Setup reminders

- Register the deployed app URL as the **OAuth redirect URI** on the OAuth app item.
- Share the v6 `_form` view (**Create only**), the `_results` view (**Query only**), the `_edit` view
  (**Query and Update only**), the survey form item,
  `DRP_Events` (Create, Query, Update) and `G4G_AIFeedback` (Create, Query) with the
  "GIS for Good Resource Assistant - Submission Access" group, and not with Everyone. Keep the source
  layer private. Add submitters to that group (ADR-0008).
