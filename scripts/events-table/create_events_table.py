"""Create the DRP Events hosted table (ADR-0005). Run by a catalog administrator; never run in CI.

The table is the registry of Disaster Response Program (DRP) disaster events, one row per event, keyed by
GlobalID. The GLIDE number is optional and never repeats when filled in (the app checks before adding).
The submission app lists events by name or GLIDE number and adds a row when a contributor registers a
new event; Survey123 reads it with pulldata("@layer") by GLIDE number.

Usage:
    python create_events_table.py --dry-run                       # print the definition, no sign-in
    python create_events_table.py --portal https://www.arcgis.com --username <you> \
        [--name DRP_Events] [--folder "GIS for Good Resource Hub"] [--group <group id>]... [--public-view]

Sign-in: --pro uses the active ArcGIS Pro sign-in (run with Pro's Python), --client-id opens an
OAuth browser sign-in (works for SSO accounts), --profile uses a stored arcgis profile, and
--username prompts for a password.
The script aborts if a service with the same name already exists; it never edits existing items.
"""
from __future__ import annotations

import argparse
import getpass
import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
XLSFORM = REPO / "docs" / "schema" / "G4G v6.xlsx"

DEFAULT_NAME = "DRP_Events"
TABLE_NAME = "Events"


def hazard_domain() -> dict:
    """Coded-value domain for hzrd_type, read from the v6 XLSForm choices sheet."""
    import openpyxl

    ws = openpyxl.load_workbook(XLSFORM, read_only=True)["choices"]
    rows = ws.iter_rows(values_only=True)
    header = [str(h).strip() if h else "" for h in next(rows)]
    ix = {h: i for i, h in enumerate(header)}
    values = [
        {"name": str(r[ix["label"]]).strip(), "code": str(r[ix["name"]]).strip()}
        for r in rows
        if r[ix["list_name"]] == "hzrd_type" and r[ix["name"]]
    ]
    if not values:
        sys.exit(f"No hzrd_type choices found in {XLSFORM}")
    return {"type": "codedValue", "name": "G4G_hzrd_type", "codedValues": values}


def table_definition() -> dict:
    def text(name, alias, length, nullable=True, domain=None):
        return {"name": name, "type": "esriFieldTypeString", "alias": alias, "length": length,
                "nullable": nullable, "editable": True, "domain": domain, "defaultValue": None}

    def tracking(name, ftype, length):
        return {"name": name, "type": ftype, "alias": name, "length": length, "nullable": True, "editable": False}

    return {
        "name": TABLE_NAME,
        "type": "Table",
        "displayField": "event_name",
        "description": "GIS for Good disaster events (DRP), one row per disaster event.",
        "objectIdField": "OBJECTID",
        "globalIdField": "GlobalID",
        "hasAttachments": False,
        "fields": [
            {"name": "OBJECTID", "type": "esriFieldTypeOID", "alias": "OBJECTID", "nullable": False, "editable": False},
            {"name": "GlobalID", "type": "esriFieldTypeGlobalID", "alias": "GlobalID", "length": 38,
             "nullable": False, "editable": False},
            text("glide_number", "GLIDE number", 20),
            text("hzrd_type", "Event hazard type", 50, domain=hazard_domain()),
            text("event_name", "Event name", 255),
            {"name": "event_start_date", "type": "esriFieldTypeDate", "alias": "Event start date", "length": 8,
             "nullable": True, "editable": True, "domain": None, "defaultValue": None},
            text("event_desc", "Event description", 1000),
            text("country_iso3", "Country (ISO3)", 3),
            tracking("CreationDate", "esriFieldTypeDate", 8),
            tracking("Creator", "esriFieldTypeString", 128),
            tracking("EditDate", "esriFieldTypeDate", 8),
            tracking("Editor", "esriFieldTypeString", 128),
        ],
        "indexes": [
            # Non-unique: a unique index would also reject a second blank GLIDE number. The app
            # prevents a filled-in GLIDE number from being registered twice (ADR-0005).
            {"name": "glide_number_idx", "fields": "glide_number", "isUnique": False, "isAscending": True,
             "description": "GLIDE number lookup"},
            {"name": "event_name_idx", "fields": "event_name", "isUnique": False, "isAscending": True,
             "description": "Event name lookup"},
        ],
        "editFieldsInfo": {"creationDateField": "CreationDate", "creatorField": "Creator",
                           "editDateField": "EditDate", "editorField": "Editor"},
    }


# No Delete: events are referenced by resource records (denormalized), so removal is an admin task.
SERVICE_CAPABILITIES = "Create,Query,Update,Editing"
EDITOR_TRACKING = {
    "editorTrackingInfo": {
        "enableEditorTracking": True,
        "enableOwnershipAccessControl": False,
        "allowOthersToUpdate": True,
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
                   help="group id to share the table (and the public view) with; repeatable")
    p.add_argument("--public-view", action="store_true",
                   help="also create a read-only (Query) view shared publicly, for Experience Builder")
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
        service_description="GIS for Good disaster events (DRP); GLIDE number optional",
        has_static_data=False,
        capabilities=SERVICE_CAPABILITIES,
        folder=args.folder,
        tags=["GIS for Good", "G4G", "DRP", "GLIDE", "events"],
        snippet="Registry of Disaster Response Program events, one row per disaster event.",
    )
    print(f"Created empty service {item.id}")
    flc = FeatureLayerCollection.fromitem(item)
    result = flc.manager.add_to_definition({"tables": [table]})
    if not result.get("success"):
        sys.exit(f"add_to_definition failed: {result}. The empty service {item.id} was left for inspection.")
    flc.manager.update_definition(EDITOR_TRACKING)

    # Read back and verify the schema and the lookup indexes.
    flc = FeatureLayerCollection.fromitem(gis.content.get(item.id))
    events = flc.tables[0]
    names = {f["name"] for f in events.properties.fields}
    missing = sorted({f["name"] for f in table["fields"]} - names)
    if missing:
        print(f"WARNING: fields missing after creation: {missing}")
    indexed = {i.get("fields", "").lower() for i in events.properties.get("indexes", [])}
    for field in ("glide_number", "event_name"):
        if field not in indexed:
            print(f"WARNING: the index on {field} was not created; add it (non-unique) for faster lookups.")

    groups = []
    for gid in args.group:
        group = gis.groups.get(gid)
        if group is None:
            print(f"WARNING: group {gid} not found; share the item manually.")
        else:
            groups.append(group)
            item.sharing.groups.add(group)

    print(f"\nEvents service item: {item.homepage}")
    print(f"Events table URL (the app's default ARCGIS_EVENTS_URL; update gcapps.json, frontend/src/config.ts and the XLSForm EVENTS_URL if it differs): {events.url}")

    if args.public_view:
        view = flc.manager.create_view(name=f"{args.name}_public", capabilities="Query")
        view.sharing.sharing_level = "EVERYONE"
        for group in groups:
            view.sharing.groups.add(group)
        if args.folder:
            view.move(args.folder)
        print(f"Public read-only view: {view.homepage}")


if __name__ == "__main__":
    main()
