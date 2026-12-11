"""Summarize G4G Feedback ("Learn from my changes", ADR-0007) to tune the extraction prompt rules.

Reads the G4G_Feedback table (read-only) and prints:
  - how many corrections there are, by website and by ArcGIS item type
  - the most-corrected fields
  - for code-list fields, the codes most often added and removed, and the most common swaps
    (removed X and added Y in the same correction)
  - for text fields, a few example before/after values
  - the most recent submitter explanations

Patterns that recur across websites belong in the SYSTEM_PROMPT rules in api/extract/index.ts; the
per-example guidance only reaches drafts of similar resources.

Usage (ArcGIS Pro's Python, signed in as the table owner or a member of a group it is shared with):
    python summarize_feedback.py --pro [--url <table url>] [--since 2025-01-01] [--top 15] [--explanations 20]
"""
from __future__ import annotations

import argparse
import getpass
import json
import sys
from collections import Counter
from datetime import datetime, timezone

DEFAULT_URL = "https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/G4G_Feedback/FeatureServer/0"
# Usernames (Creator/Editor) are deliberately not read.
FIELDS = "OBJECTID,resource_domain,item_type,changed_fields,explanation,diff_json,CreationDate"


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--url", default=DEFAULT_URL, help="G4G_Feedback table URL (layer /0)")
    p.add_argument("--since", help="only corrections saved on or after this date (YYYY-MM-DD)")
    p.add_argument("--top", type=int, default=15, help="rows per ranking (default 15)")
    p.add_argument("--explanations", type=int, default=20, help="recent explanations to print (default 20)")
    p.add_argument("--portal", default="https://www.arcgis.com")
    p.add_argument("--pro", action="store_true", help="use the active ArcGIS Pro sign-in")
    p.add_argument("--profile", help="stored arcgis profile name")
    p.add_argument("--username")
    return p.parse_args()


def as_list(v) -> list[str]:
    return [str(x) for x in v] if isinstance(v, list) else []


def short(v, n=90) -> str:
    s = "(blank)" if v in (None, "", []) else json.dumps(v, ensure_ascii=False)
    return s if len(s) <= n else s[: n - 1] + "…"


def main() -> None:
    args = parse_args()
    from arcgis.features import Table
    from arcgis.gis import GIS

    if args.pro:
        gis = GIS("pro")
    elif args.profile:
        gis = GIS(profile=args.profile)
    elif args.username:
        gis = GIS(args.portal, args.username, getpass.getpass(f"Password for {args.username}: "))
    else:
        sys.exit("Pass --pro, --profile or --username.")

    where = "1=1"
    if args.since:
        where = f"CreationDate >= DATE '{args.since}'"
    rows = [f.attributes for f in Table(args.url, gis=gis).query(
        where=where, out_fields=FIELDS, order_by_fields="CreationDate DESC", return_all_records=True).features]
    print(f"{len(rows)} corrections" + (f" since {args.since}" if args.since else ""))
    if not rows:
        return

    domains = Counter(r.get("resource_domain") or "(none)" for r in rows)
    types = Counter(r.get("item_type") or "(not an ArcGIS item)" for r in rows)
    fields, added, removed, swaps = Counter(), Counter(), Counter(), Counter()
    text_examples: dict[str, list[tuple]] = {}
    no_change = 0
    for r in rows:
        try:
            diff = json.loads(r.get("diff_json") or "{}")
        except ValueError:
            diff = {}
        if not diff:
            no_change += 1
        for field, change in diff.items():
            fields[field] += 1
            ai, final = change.get("ai"), change.get("final")
            if isinstance(ai, list) or isinstance(final, list):
                a, b = set(as_list(ai)), set(as_list(final))
                plus, minus = sorted(b - a), sorted(a - b)
                added.update(f"{field}: {c}" for c in plus)
                removed.update(f"{field}: {c}" for c in minus)
                swaps.update(f"{field}: {x} -> {y}" for x in minus for y in plus)
            else:
                text_examples.setdefault(field, []).append((ai, final))

    def table(title: str, counter: Counter) -> None:
        print(f"\n{title}")
        for key, n in counter.most_common(args.top):
            print(f"  {n:4}  {key}")

    table("By website", domains)
    table("By ArcGIS item type", types)
    table("Most-corrected fields", fields)
    print(f"  ({no_change} corrections changed no field; see their explanations)")
    table("Codes most often added", added)
    table("Codes most often removed", removed)
    table("Most common swaps (removed -> added in the same correction)", swaps)

    print("\nText fields: recent before -> after")
    for field, pairs in sorted(text_examples.items(), key=lambda kv: -len(kv[1])):
        print(f"  {field} ({len(pairs)})")
        for ai, final in pairs[:3]:
            print(f"    {short(ai)} -> {short(final)}")

    print("\nRecent explanations")
    for r in rows[: args.explanations]:
        when = r.get("CreationDate")
        date = datetime.fromtimestamp(when / 1000, timezone.utc).date().isoformat() if when else "?"
        print(f"  {date}  {r.get('resource_domain') or '-'}  [{r.get('changed_fields') or 'no changes'}]")
        print(f"        {short(r.get('explanation'), 300)}")


if __name__ == "__main__":
    main()