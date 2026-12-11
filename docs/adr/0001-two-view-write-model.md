# ADR-0001 — Write to the submission view; the catalog view is read by ExB and Sal

## Status
Accepted

## Context
The hosted feature layer is exposed through two endpoints:
- `…_form/FeatureServer/0`: the Survey123 **submission view**. Capabilities `Create,Editing`, geometry
  required (`enableNullGeometry:false`), anonymous query disabled.
- A public **catalog view**: Query only, anonymous query enabled. It is consumed by the Experience
  Builder app and the "Ask Sal" chat shell, which reads feature **attachments** for thumbnails.

Both views sit over the same private source layer (ADR-0006), so a feature created via the submission
view (and its attachment) appears in the catalog view.

## Decision
This app **writes only to the `_form` submission view** (via client-side `applyEdits` + `addAttachment`).
It never writes to the catalog view, and it doesn't read it either. The one read of catalog records, the
duplicate check, goes to the Query-only `_results` view with the signed-in user's token (ADR-0008).

## Consequences
- New submissions are structurally identical to Survey123 submissions, so downstream ExB/Sal consumers
  keep working unchanged.
- The app needs no anonymous access to any view.
- The view URLs are configuration; if Esri re-provisions the views, they must be updated.
