# ADR-0008 — Sign-in-only submission through one access group

## Status
Accepted (schema v6).

## Context
The legacy `_form` view was shared with Everyone, so anyone with the link could add records. The v6
app also needs to read existing records for the duplicate check (ADR-0001), but the `_form` view has no
Query, and the public catalog view for Experience Builder and Sal doesn't exist yet. It belongs to those
readers, not to the submission flow, and it shouldn't carry submission-only needs.

## Decision
- **Submitters sign in.** There is no anonymous submission through this app or the survey.
- One **regular** group (not shared-update), "GIS for Good Resource Assistant - Submission Access"
  (`9186adcbd0934f028d64ba258c84501a`), grants access. The following items are private and shared with
  it (and with "GIS for Good Resource Assistant Group"), never with Everyone:
  - the v6 `_form` view (`fcf8cef6f6834351895fe06c419c15fb`): Create only;
  - the v6 survey form item (`2e375c7d13204031887c5915a8b92f19`);
  - the v6 `_results` view (`a96a4cd770fd4fd2bd16a9ea9c418b8e`): **Query only** (Extract turned off);
  - `DRP_Events` (`a22cd6cb05ed447da0bca2b452ee7797`): Create, Query, Update;
  - `G4G_AIFeedback` (`9ea9c47a45684a81b6b5fc893905c1e5`): Create, Query.
- The **duplicate check reads the `_results` view** with the signed-in user's token
  (`ARCGIS_RESULTS_URL`, defaulting to it). `DRP_Events_public` stays shared with Everyone for the
  Survey123 event lookup and Experience Builder.

## Consequences
- Access is managed by group membership: adding a submitter to the group is the only setup step.
- Group members can read every record through `_results`, including `Creator` / `Editor` usernames.
  That is acceptable for a sign-in-only group of contributors, and Extract is off so they can't bulk
  export. The view is never shared with Everyone.
- If a user can't read `_results` (not in the group, or offline), the duplicate check is skipped and
  the submission isn't blocked.
- The public catalog view stays a separate concern for Experience Builder and Sal.
