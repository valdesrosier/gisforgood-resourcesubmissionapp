# G4G resource edit view (`_edit`)

"View / edit this resource" (ADR-0011): a contributor opens an existing catalog record from the
related-resources pop-up and adds context. The app reads the record and saves the changes through this
view.

**Created** (owner `vdesrosier_esriaiddev`): "GIS4Good Resource Submission_edit", a hosted view of the
v6 source layer `ec57d39d39c64e7caa66745c9dad64ac`, item `53cf1fea2a134195ab24e2c94f08bf2c`:
`https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/service_ae106f138c834db8afc44b2ecf66f667_edit/FeatureServer/0`.
The app uses it by default (`ARCGIS_EDIT_URL`).

- **Capabilities:** Query, Update. No Create (new resources go through `_form`) and no Delete
  (`allowOthersToDelete` off). No anonymous access.
- **Hidden fields:** `Creator`, `Editor`, `CreationDate`, `status`, `thumbnailURL`, `evt_found_note`,
  `evt_new_note`. `EditDate` stays visible: the app compares it to notice a record that changed while it
  was open.
- **Attachments** are enabled, so a record without a thumbnail can get one. The app never deletes
  attachments.
- **Sharing:** "GIS for Good Resource Assistant - Submission Access" (`9186adcbd0934f028d64ba258c84501a`)
  and "GIS for Good Resource Assistant Group" (`f73fe4a832f34e458f89c4b8fa0093e9`). Not Everyone.

The `_form`, `_results` and public views are not changed.

## Script

```powershell
# Print the planned definitions (no sign-in)
python create_edit_view.py --dry-run
# Create it (aborts if the name exists); share with groups by id
python create_edit_view.py --pro --group 9186adcbd0934f028d64ba258c84501a --group f73fe4a832f34e458f89c4b8fa0093e9
# Finish configuring a view that was created but not configured (safe to re-run)
python create_edit_view.py --pro --configure <view item id>
```

Run with ArcGIS Pro's Python (`arcgispro-py3`) for `--pro`, as the owner of the source layer.

An owner or administrator of the source layer may bypass a view's capabilities, so the app's own rules
(no delete call, never drop an existing tag) are the second line of defence.
