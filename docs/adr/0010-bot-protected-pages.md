# ADR-0010 — Bot-protected pages: a real-browser fallback, then pasted text

## Status
Accepted (schema v6).

## Context
Many sites in the catalog sit behind bot management. The server-side fetch in `/api/extract` and the
link check (`/api/linkcheck`) are refused before any page content arrives:

- **Akamai** (esri.com, fema.gov): HTTP 403 with `Server: AkamaiGHost`, even with a full Chrome user agent
  and headers. The block is on the TLS/bot fingerprint, not the user agent.
- **Cloudflare** (ifrc.org, unhcr.org): HTTP 403 with `cf-mitigated: challenge`.
- **AWS WAF** (reliefweb.int, data.humdata.org): HTTP 202 with an empty body and
  `x-amzn-waf-action: challenge`.

The esri.com blog "Lebanese Red Cross…" ended as "Needs attention: the page could not be read", and the
link check called the 403 a failure. A refusal from a bot wall doesn't mean the link is dead.

No cheaper route exists for esri.com. Its RSS feed and the AEM `.model.json` rendition get the same
Akamai 403, and the `/content/esri-sites/…model.json` path returns 404.

## Decision
`/api/extract` reads a page through a three-step chain (`shared/pageAccess.ts` `readPage`):

1. **Direct fetch**, as before (SSRF guard, size and time limits). Most sites end here.
2. **Real-browser render through ScreenshotOne** (`format=markdown`), used only when the direct fetch was
   refused by bot protection, failed outright, or returned under 200 characters of text. This is not
   used for 404/410 or DNS failures, and not when an ArcGIS item supplied the context. The render:
   - sets `ignore_host_errors=true`, because ScreenshotOne otherwise refuses to render hosts that
     answered 403/202 to it;
   - sets `fail_if_content_contains` for known challenge text ("Performing security verification",
     "errors.edgesuite.net", …). A challenged browser then fails the request, which ScreenshotOne
     neither charges nor caches, so a retry gets a fresh browser;
   - is checked for soft 404s and challenge text, and is capped at the same 20,000 characters of
     page text with a 45-second timeout.
3. **Pasted page text** in the UI (single entry and each bulk row): when both reads fail, the API
   returns 502 `{code: 'unreadable', reason}` and the app shows a "Paste the page text" box. The AI then
   drafts from the pasted text (`pageText`, at least 50 characters; the prompt says the text was
   pasted).

The link check has a new **`protected`** verdict ("the site blocks automated checks"). It runs before
the other verdicts, isn't treated as dead, adds no note to a bulk row, and the row is scanned normally.

We do **not** solve CAPTCHAs or route through proxy "unlockers". Getting past an active challenge is
circumventing the site's access control. When a real browser is challenged too, a person reads the page
and pastes it.

The thumbnail stays a separate screenshot call. ScreenshotOne can return extra content alongside a
screenshot only as CDN links, which would add a fetch and complexity for one credit only on blocked
pages.

## Consequences
- The esri.com blog (Akamai) and ReliefWeb (AWS WAF) now draft automatically (pageSource `rendered`).
  Normal sites keep the direct path.
- A rendered read takes about 9–17 s (up to 27 s for Cloudflare), against 6–7 s direct. It costs one
  extra ScreenshotOne render (about $0.006–0.009 above the plan quota). Renders that fail, including
  challenged ones, aren't charged.
- Cloudflare challenges are intermittent for the render (it got through in about 2 of 10 tries), and
  some Akamai sites (fema.gov) deny the real browser too. Those pages fall through to the paste box,
  with a reason naming the protection.
- The page text in the draft comes from a third party (ScreenshotOne) for blocked pages. That service
  already sees every URL for thumbnails, so no new data leaves the app.
