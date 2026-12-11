"""Create the G4G AI Feedback hosted table (ADR-0007). Run by a catalog administrator; never run in CI.

"Learn from my changes": when a submitter opts in, the submission app adds one row describing how they
corrected the AI draft (the AI and the submitted value of every changed field, as JSON) plus their
explanation. Later extractions read a few relevant rows (never the Creator/Editor usernames) and add
them to the prompt as guidance.

Usage:
    python create_feedback_table.py --dry-run                     # print the definition, no sign-in
    python create_feedback_table.py --pro [--name G4G_AIFeedback] [--folder "GIS for Good Resource Hub"] \
        [--group <group id>]

Sign-in: --pro uses the active ArcGIS Pro sign-in (run with Pro's Python), --client-id opens an
OAuth browser sign-in (works for SSO accounts), --profile uses a stored arcgis profile, and
--username prompts for a password.
The script aborts if a service with the same name already exists; it never edits existing items.
The service stays private; share it with the groups that hold the submission (_form) view and the
Events table so submitters can save and read corrections.
"""
from __future__ import annotations

import argparse
import getpass
import json
import sys

DEFAULT_NAME = "G4G_AIFeedback"
TABLE_NAME = "Feedback"

# Text lengths; keep in sync with FEEDBACK_LENGTHS in shared/feedback.ts.
LENGTHS = {
    "resource_url": 2048,
    "resource_domain": 255,
    "item_type": 100,
    "resource_name": 255,
    "resource_globalid": 38,
    "changed_fields": 1000,
    "explanation": 2000,
    "diff_json": 16000,
}
ALIASES = {
    "resource_url": "Resource URL",
    "resource_domain": "Resource website (registrable domain)",
    "item_type": "ArcGIS item type",
    "resource_name": "Resource name",
    "resource_globalid": "Resource GlobalID",
    "changed_fields": "Changed fields",
    "explanation": "Submitter explanation",
    "diff_json": "AI draft vs submitted values (JSON)",
}


def table_definition() -> dict:
    def text(name):
        return {"name": name, "type": "esriFieldTypeString", "alias": ALIASES[name], "length": LENGTHS[name],
                "nullable": True, "editable": True, "domain": None, "defaultValue": None}

    def tracking(name, ftype, length):
        return {"name": name, "type": ftype, "alias": name, "length": length, "nullable": True, "editable": False}

    return {
        "name": TABLE_NAME,
        "type": "Table",
        "displayField": "resource_name",
        "description": "GIS for Good submitter corrections to AI drafts (Learn from my changes, opt-in).",
        "objectIdField": "OBJECTID",
        "globalIdField": "GlobalID",
        "hasAttachments": False,
        "fields": [
            {"name": "OBJECTID", "type": "esriFieldTypeOID", "alias": "OBJECTID", "nullable": False, "editable": False},
            {"name": "GlobalID", "type": "esriFieldTypeGlobalID", "alias": "GlobalID", "length": 38,
             "nullable": False, "editable": False},
            text("resource_url"),
            text("resource_domain"),
            text("item_type"),
            text("resource_name"),
            text("resource_globalid"),
            {"name": "resource_objectid", "type": "esriFieldTypeInteger", "alias": "Resource OBJECTID",
             "nullable": True, "editable": True, "domain": None, "defaultValue": None},
            text("changed_fields"),
            text("explanation"),
            text("diff_json"),
            tracking("CreationDate", "esriFieldTypeDate", 8),
            tracking("Creator", "esriFieldTypeString", 128),
            tracking("EditDate", "esriFieldTypeDate", 8),
            tracking("Editor", "esriFieldTypeString", 128),
        ],
        "indexes": [
            {"name": "resource_domain_idx", "fields": "resource_domain", "isUnique": False, "isAscending": True,
             "description": "Rank corrections by website"},
            {"name": "item_type_idx", "fields": "item_type", "isUnique": False, "isAscending": True,
             "description": "Rank corrections by ArcGIS item type"},
        ],
        "editFieldsInfo": {"creationDateField": "CreationDate", "creatorField": "Creator",
                           "editDateField": "EditDate", "editorField": "Editor"},
    }


# Add and read only: corrections are append-only; the owner or an administrator prunes rows.
SERVICE_CAPABILITIES = "Create,Query,Editing"
EDITOR_TRACKING = {
    "editorTrackingInfo": {
        "enableEditorTracking": True,
        "enableOwnershipAccessControl": False,
        "allowOthersToUpdate": False,
        "allowOthersToDelete": False,
        "allowOthersToQuery": True,
        "allowAnonymousToUpdate": False,
        "allowAnonymousToDelete": False,
    }
}


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--dry-run", action="store_true", help="print the definitions and exit (no sign-in)")
    p.add_argument("--portal", default="https://www.arcgis.com")
    p.add_argument("--username")
    p.add_argument("--profile", help="stored arcgis profile name (instead of --username)")
    p.add_argument("--pro", action="store_true",
                   help="use the active ArcGIS Pro sign-in (run with ArcGIS Pro's Python)")
    p.add_argument("--client-id", help="OAuth app client ID for interactive browser sign-in (SSO accounts)")
    p.add_argument("--name", default=DEFAULT_NAME, help=f"service name (default {DEFAULT_NAME})")
    p.add_argument("--folder", help="destination folder in the owner's content")
    p.add_argument("--group", action="append", default=[],
                   help="group id to share with (repeatable); use the groups that hold the _form view")
    return p.parse_args()


def main() -> None:
    args = parse_args()
    table = table_definition()
    if args.dry_run:
        print(json.dumps({"serviceCapabilities": SERVICE_CAPABILITIES, **EDITOR_TRACKING, "tables": [table]}, indent=2))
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

    if not gis.content.is_service_name_available(args.name, "featureService"):
        sys.exit(f"A feature service named {args.name!r} already exists. Aborting; nothing was changed.")

    item = gis.content.create_service(
        name=args.name,
        service_description="GIS for Good: submitter corrections to AI drafts (opt-in)",
        has_static_data=False,
        capabilities=SERVICE_CAPABILITIES,
        folder=args.folder,
        tags=["GIS for Good", "G4G", "feedback", "AI"],
        snippet="Opt-in corrections submitters made to AI-drafted catalog entries; guides future drafts.",
    )
    print(f"Created empty service {item.id}")
    flc = FeatureLayerCollection.fromitem(item)
    result = flc.manager.add_to_definition({"tables": [table]})
    if not result.get("success"):
        sys.exit(f"add_to_definition failed: {result}. The empty service {item.id} was left for inspection.")
    flc.manager.update_definition(EDITOR_TRACKING)

    flc = FeatureLayerCollection.fromitem(gis.content.get(item.id))
    feedback = flc.tables[0]
    names = {f["name"] for f in feedback.properties.fields}
    missing = sorted({f["name"] for f in table["fields"]} - names)
    if missing:
        print(f"WARNING: fields missing after creation: {missing}")
    lengths = {f["name"]: f.get("length") for f in feedback.properties.fields}
    for name, length in LENGTHS.items():
        if lengths.get(name) != length:
            print(f"WARNING: {name} length is {lengths.get(name)}, expected {length}")

    for gid in args.group:
        group = gis.groups.get(gid)
        if group is None:
            print(f"WARNING: group {gid} not found; share the item manually.")
        else:
            item.sharing.groups.add(group)

    print(f"\nFeedback service item: {item.homepage}")
    print(f"Feedback table URL (the app's default ARCGIS_FEEDBACK_URL; update gcapps.json and frontend/src/config.ts if it differs): {feedback.url}")


if __name__ == "__main__":
    main()