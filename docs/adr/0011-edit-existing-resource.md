# ADR-0011 — Editing an existing resource: an update-only view and add-only tags

## Status
Accepted (schema v6).

## Context
When a contributor scans a link, the app lists related catalog records (same or similar link, same
section of a website, similar name) and asks them to confirm before submitting another one. Often the
right answer is not a second record but more context on the existing one: a better name, a date, more
keywords, another SDG, a Hub. Contributors had no way to do that. The `_form` view is Create only
(ADR-0001), and the source layer is private.

The catalog owner wants contributors to add context without losing what is already there. Tags that are
on a record were chosen by whoever submitted or curated it, and the Resource Explorer and the Hubs rely on
them.

## Decision
**A new update-only view, `_edit`** (item `53cf1fea2a134195ab24e2c94f08bf2c`,
`ARCGIS_EDIT_URL`, created by `scripts/edit-view/create_edit_view.py`):

- A hosted view of the v6 source layer with **Query and Update only**: no Create, no Delete
  (`allowOthersToDelete` off), and no anonymous access.
- It hides the fields the app doesn't edit: `Creator`, `Editor`, `CreationDate`, `status`,
  `thumbnailURL` and the two event notes. Attachments are enabled so a record without a thumbnail can get
  one.
- It is shared with the "GIS for Good Resource Assistant - Submission Access" and "GIS for Good Resource
  Assistant Group" groups, and not with Everyone. `_form`, `_results` and the public view are unchanged.

**The edit flow in the app:**

- Each match in the related-resources pop-up (single entry) and each duplicate match in a bulk row has a
  **"View / edit this resource"** button. It opens the record in the normal review form, under an
  "Editing an existing resource" banner. The AI does not run over an existing record.
- **Multi-select tags are add-only:** keywords, formats, data categories, SDGs, IM phases, analytics
  workflows, capabilities and the hazard, DRM phase, mission sector and use-case specifics. Values already
  on the record show as locked chips; the contributor can add values but not remove them. A legacy code
  that is no longer a choice is kept. The gates of a field that already has specific values are held, so
  a "specific" answer can't be turned back into "generic" (which would blank the tags, ADR-0004).
- **Single-answer fields are editable:** name, date, description, organization, region or country,
  resource type, DRP and the disaster, priority and so on. **Hub settings** can be set or cleared.
- **Edits go live right away.** No edit note is required. Nothing is written to `G4G_AIFeedback`: the
  "Learn from my changes" box is hidden while editing.
- **The thumbnail is kept.** Attachments are never deleted or replaced. A record without one can get one
  (optional), added as an attachment after the update, and only if the record still has none at save
  time. If the attachments can't be read, the record is treated as having a thumbnail.

**Save rules (`shared/editMerge.ts`):**

1. At save time the app re-reads the live record through `_edit`.
2. It merges three ways: the record as opened, the contributor's form, and the live record. Tags are the
   union of all three, so a value added by someone else in the meantime is kept too. For a single-answer
   field, a change on only one side wins.
3. If the same single-answer field was changed both by the contributor and by someone else, **nothing is
   written**. The form reloads with the other person's changes, keeps the contributor's answers in those
   fields, and lists each conflict (theirs and yours) so they can check and save again.
4. The update sends only the changed attributes, by objectid, with `applyEdits` (`rollbackOnFailure`).
   Geometry is sent only when the country or region changes. `status` and `thumbnailURL` are never
   written. The stored keywords string is kept as it is; new keywords are appended to it. The diff is
   checked once more before writing, and the save is refused if any existing tag would be dropped.
5. A DRP record opens with its own registered disaster picked, without rewriting its stored event fields.
   Choosing a different disaster copies that disaster's fields, and a new disaster is registered the same
   way as a new submission (ADR-0005); a GLIDE number is never registered twice.

## Consequences
- Contributors improve existing records instead of creating near-duplicates. The related-records warning
  becomes a way in, not only a warning.
- Removing a tag, deleting a record or deleting an attachment still needs a catalog administrator, in the
  source layer. That is intended.
- Any group member can change a record's name, description and other single answers. The source layer's
  edit tracking records who changed it last (`Editor`, `EditDate`), but there is no history of old values.
- The view's Update-only capability protects against creating or deleting through it. An owner or
  administrator of the layer may bypass a view's capabilities, so the app's own rules (no delete call, no
  dropped tags) are the second line of defence.
- `_form` (ADR-0001), the user-token write (ADR-0003) and the sign-in group (ADR-0008) still hold. The
  edit view is one more private layer that the group needs access to.
