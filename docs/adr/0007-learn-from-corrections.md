# ADR-0007 — Learn from submitters' corrections (opt-in)

## Status
Accepted (schema v6).

## Context
The extraction model makes repeatable mistakes, for example tagging a hazard on mine-action pages or
missing a format a website always uses. Submitters fix these in the review form, but every fix is lost
after the submission, so the next draft from the same website repeats the mistake.

Not every edit is a lesson. A submitter may change several fields for local reasons when only one was
really wrong, so a raw diff can't be trusted on its own.

## Decision
- **Opt-in capture.** A "Learn from my changes" checkbox at the bottom of the review form, unchecked by
  default. Ticking it reveals a required explanation ("If only one thing was really wrong, say so").
  Nothing is saved unless the box is ticked.
- **G4G_Feedback table** (private hosted table, `scripts/feedback-table/create_feedback_table.py`,
  Create and Query only, editor tracking on). After the resource is written, the browser adds one row
  with the signed-in user's session: resource URL, registrable domain, ArcGIS item type, resource name,
  GlobalID and OBJECTID, the changed fields, the explanation, and `diff_json` (the AI and the submitted
  value of every changed AI-drafted field). Values are compared as they are written (`buildFeature`), so
  a subset cleared by a gate counts as a correction and code order doesn't. Username and date come from
  editor tracking. The row is saved even when no field changed (the explanation can still teach).
  **A failure to save feedback never fails the submission**; the done screen says whether it was saved.
- **Automatic learning.** Before each scan, the browser reads the most recent 300 rows (only
  `OBJECTID, resource_domain, item_type, changed_fields, explanation, diff_json, CreationDate`; never
  `Creator`/`Editor`), caches them for ten minutes (refreshed after the user's own save) and waits at most
  four seconds. It ranks them (same website, then same ArcGIS item type, then most recent; at most half
  may match neither) and sends the top 8 with the URL to `/api/extract`.
- The API rebuilds every example from whitelisted, length-capped fields (emails masked), re-ranks with
  the actual item type, keeps 4, and adds a block of at most about 4,000 characters to the prompt. A
  system rule says the submitter's note is authoritative ("only X was wrong" means learn only from X),
  lessons apply only to comparable resources, and the page itself still decides every value. The
  response reports `learnedFrom` (corrections used).
- Everything degrades silently: no table, no access, or a slow read means a normal scan.
- `ARCGIS_FEEDBACK_URL` (`feedbackUrl` in `_config.js`) defaults to the G4G_Feedback table.
- `scripts/feedback-table/summarize_feedback.py` summarizes the table (most-corrected fields, codes
  added and removed, common swaps, recent explanations) so recurring lessons can be moved into the
  prompt rules.

## Why the browser relays corrections
The table is private and the API holds no ArcGIS credential, and the user's token must never reach the
API (ADR-0003). So the browser reads the table with the user's session and sends a few sanitized
examples. A client could send fabricated examples, but they only affect its own draft, which the
submitter reviews anyway.

## Consequences
- Drafts improve right away for websites and item types that were corrected before, at a cost of up to
  about 1,000 prompt tokens per scan.
- Submitters who can read the table can see who wrote each row through REST (editor tracking).
  Usernames are never read by the app and never reach the model.
- A wrong correction can mislead later drafts of similar resources. The submitter's note, the
  "comparable resources only" rule and periodic review with the summary script limit this; an
  administrator can delete bad rows (the table has no Delete capability for submitters).
- The table must be shared with the same groups as the `_form` view and G4G_Events before go-live, or
  saving and learning are skipped for those submitters.
