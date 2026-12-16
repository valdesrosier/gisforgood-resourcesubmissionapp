"""
Create the update-only `_edit` view of the v6 resource layer (ADR-0011).

The app's "View / edit this resource" action reads one record through this view and saves changes with
applyEdits updateFeatures. The view allows Query and Update only: no Create (new resources go through
`_form`) and no Delete. It hides the usernames and timestamps the app doesn't need (Creator, Editor,
CreationDate), the two always-blank note fields and the fields the app never edits (status,
thumbnailURL). EditDate stays visible: the app compares it to detect a record that changed while it
was open. The `_form`, `_results` and public views are not touched.

    # print the planned definitions (no sign-in)
    python create_edit_view.py --dry-run

    # create it with the active ArcGIS Pro sign-in (run with ArcGIS Pro's Python)
    python create_edit_view.py --pro --group 9186adcbd0934f028d64ba258c84501a --group f73fe4a832f34e458f89c4b8fa0093e9

Run it as the owner of the source layer. It aborts without changes if the view name is taken. If the
view was created but configuring it failed, finish it with `--configure <view item id>` (safe to re-run).
"""
from __future__ import annotations

import argparse
import getpass
import json
import sys
import time

SOURCE_ITEM_ID = "ec57d39d39c64e7caa66745c9dad64ac"
DEFAULT_NAME = "service_ae106f138c834db8afc44b2ecf66f667_edit"
CAPABILITIES = "Query,Update,Editing"

# Hidden in the view. Everything else (objectid, globalid, EditDate and every catalog field) stays visible.
HIDDEN_FIELDS = ["Creator", "Editor", "CreationDate", "evt_found_note", "evt_new_note", "status", "thumbnailURL"]

SERVICE_DEFINITION = {
    "capabilities": CAPABILITIES,
    "syncEnabled": False,
    "editorTrackingInfo": {
        "enableEditorTracking": True,
        "enableOwnershipAccessControl": True,
        "allowOthersToQuery": True,
        "allowOthersToUpdate": True,
        "allowOthersToDelete": False,
        "allowAnonymousToQuery": False,
        "allowAnonymousToUpdate": False,
        "allowAnonymousToDelete": False,
    },
}


def layer_definition() -> dict:
    return {"fields": [{"name": n, "visible": False} for n in HIDDEN_FIELDS]}


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--dry-run", action="store_true", help="print the definitions and exit (no sign-in)")
    p.add_argument("--portal", default="https://www.arcgis.com")
    p.add_argument("--username")
    p.add_argument("--profile", help="stored arcgis profile name (instead of --username)")
    p.add_argument("--pro", action="store_true",
                   help="use the active ArcGIS Pro sign-in (run with ArcGIS Pro's Python)")
    p.add_argument("--client-id", help="OAuth app client ID for interactive browser sign-in (SSO accounts)")
    p.add_argument("--source", default=SOURCE_ITEM_ID, help=f"source layer item id (default {SOURCE_ITEM_ID})")
    p.add_argument("--name", default=DEFAULT_NAME, help=f"view service name (default {DEFAULT_NAME})")
    p.add_argument("--configure", metavar="ITEM_ID",
                   help="configure an existing view instead of creating one (re-runnable)")
    p.add_argument("--group", action="append", default=[], help="group id to share the view with; repeatable")
    return p.parse_args()


def main() -> None:
    args = parse_args()
    if args.dry_run:
        print(json.dumps({"service": SERVICE_DEFINITION, "layer0": layer_definition()}, indent=2))
        return

    from arcgis.features import FeatureLayerCollection
    from arcgis.gis import GIS

    if args.pro:
        gis = GIS("pro")
    elif args.profile:
        gis = GIS(profile=args.profile)
    elif args.client_id:
        gis = GIS(args.portal, client_id=args.client_id)
    elif args.username:
        gis = GIS(args.portal, args.username, getpass.getpass(f"Password for {args.username}: "))
    else:
        sys.exit("Pass --pro, --profile, --client-id or --username (or --dry-run).")
    print(f"Signed in to {gis.properties.portalHostname} as {gis.users.me.username}")

    source = gis.content.get(args.source)
    if source is None:
        sys.exit(f"Source item {args.source} not found.")

    if args.configure:
        view = gis.content.get(args.configure)
        if view is None or "View Service" not in view.typeKeywords:
            sys.exit(f"{args.configure} is not a view item.")
    else:
        if not gis.content.is_service_name_available(args.name, "featureService"):
            sys.exit(f"A feature service named {args.name!r} already exists. Aborting; nothing was changed. "
                     "To finish configuring an existing view, pass --configure <item id>.")
        # Same folder as the source layer and its other views.
        owner = gis._con.get(f"{gis._portal.resturl}content/users/{gis.users.me.username}", {"f": "json", "num": 1})
        folder = next((f["title"] for f in owner.get("folders", []) if f["id"] == source.ownerFolder), None)
        # visible_fields is not passed: create_view applies it before the new view has layers and fails.
        view = FeatureLayerCollection.fromitem(source).manager.create_view(
            name=args.name, updateable=True, capabilities=CAPABILITIES, folder=folder)
        print(f"Created view {view.id} in folder {folder or 'root'}")

    configure(gis, source, view, args.group)


def configure(gis, source, view, group_ids: list[str]) -> None:
    """Capabilities, editor tracking, hidden fields, title and sharing. Safe to re-run."""
    from arcgis.features import FeatureLayerCollection

    for _ in range(30):  # a new view's layers can take a few seconds to appear
        if gis._con.get(view.url, {"f": "json"}).get("layers"):
            break
        time.sleep(2)
    vflc = FeatureLayerCollection.fromitem(view)
    vflc.manager.update_definition(SERVICE_DEFINITION)
    vflc.layers[0].manager.update_definition(layer_definition())
    view.update(item_properties={
        "title": f"{source.title}_edit",
        "snippet": "Update-only view for the submission app's View / edit action. No Create or Delete.",
    })
    for gid in group_ids:
        group = gis.groups.get(gid)
        if group is None:
            print(f"WARNING: group {gid} not found; share the view manually.")
        else:
            view.sharing.groups.add(group)

    # Read back and verify.
    view = gis.content.get(view.id)
    service = gis._con.get(view.url, {"f": "json"})
    layer = gis._con.get(f"{view.url}/0", {"f": "json"})
    leaked = sorted(set(HIDDEN_FIELDS) & {f["name"] for f in layer.get("fields", [])})
    print(f"Capabilities: service {service.get('capabilities')}, layer {layer.get('capabilities')}")
    print(f"Editor tracking: {service.get('editorTrackingInfo')}")
    print(f"Hidden fields still visible: {leaked or 'none'}")
    print(f"Sharing: {view.access}; groups {[g.title for g in view.sharing.groups.list()]}")
    print(f"\nEdit view item: {view.homepage}")
    print(f"Edit view URL (the app's default ARCGIS_EDIT_URL): {view.url}/0")

if __name__ == "__main__":
    main()
