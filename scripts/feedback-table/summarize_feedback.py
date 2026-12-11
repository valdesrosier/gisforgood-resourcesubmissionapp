"""Summarize G4G AI Feedback ("Learn from my changes", ADR-0007) to tune the extraction prompt rules.

Reads the G4G_AIFeedback table (read-only) and prints:
  - how many corrections there are, by website and by ArcGIS item type
  - the most-corrected fields
  - for code-list fields, the values most often added and removed, and the most common swaps
    (removed X and added Y in the same correction)
  - for text fields, a few example before/after values
  - the most recent submitter explanations, each with its changes in plain words
    ("SDGs: added SDG 1 No Poverty; removed SDG 13 Climate Action")

Fields and values are shown with the same short labels as the review form (shared/feedbackLabels.json,
plus the choice labels in docs/schema/G4G v6.xlsx); codes are used when those files aren't found.

Patterns that recur across websites belong in the SYSTEM_PROMPT rules in api/extract/index.ts; the
per-example guidance only reaches drafts of similar resources.

Usage (ArcGIS Pro's Python, signed in as the table owner or a member of a group it is shared with):
    python summarize_feedback.py --pro [--url <table url>] [--since 2025-01-01] [--top 15] [--explanations 20]
"""
from __future__ import annotations

import argparse
import getpass
import json
import re
import sys
from collections import Counter
import datetime as dt
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LABELS_JSON = ROOT / "shared" / "feedbackLabels.json"
XLSFORM = ROOT / "docs" / "schema" / "G4G v6.xlsx"

DEFAULT_URL = "https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/G4G_AIFeedback/FeatureServer/0"
# Usernames (Creator/Editor) are deliberately not read.
FIELDS = "OBJECTID,resource_domain,item_type,changed_fields,explanation,diff_json,CreationDate"


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--url", default=DEFAULT_URL, help="G4G_AIFeedback table URL (layer /0)")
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


class Labels:
    """Short field and value labels, mirroring fieldLabel/valueLabel/describeChange in shared/feedback.ts."""

    def __init__(self) -> None:
        self.fields: dict[str, dict] = {}
        self.values: dict[str, dict[str, str]] = {}
        self.choices: dict[str, dict[str, str]] = {}
        try:
            data = json.loads(LABELS_JSON.read_text(encoding="utf-8"))
            self.fields, self.values = data["fields"], data["values"]
        except (OSError, ValueError, KeyError):
            pass
        try:
            import openpyxl

            wb = openpyxl.load_workbook(XLSFORM, read_only=True)
            for list_name, name, label, *_ in wb["choices"].iter_rows(min_row=2, max_col=3, values_only=True):
                if list_name and name:
                    self.choices.setdefault(str(list_name), {})[str(name)] = re.sub(
                        r"\s+", " ", re.sub(r"<[^>]+>", "", str(label or name))).strip()
        except Exception:  # noqa: BLE001 - labels are a nicety; fall back to codes
            pass

    def field(self, f: str) -> str:
        return self.fields.get(f, {}).get("label", f)

    def value(self, f: str, v: str) -> str:
        lst = self.fields.get(f, {}).get("list")
        if not lst:
            return v
        if v in self.values.get(lst, {}):
            return self.values[lst][v]
        label = self.choices.get(lst, {}).get(v)
        if not label:
            return v
        return re.sub(r"^[A-Z]{2} - ", "", label) if lst == "hzrd_type" else label

    def describe(self, f: str, ai, final) -> str:
        lab = lambda v: self.value(f, v)  # noqa: E731
        if f == "keywords":
            split = lambda v: [k.strip() for k in (v if isinstance(v, list) else str(v or "").split(",")) if k.strip()]  # noqa: E731
            return f"{self.field(f)}: {added_removed(split(ai), split(final), str, str.lower)}"
        if isinstance(ai, list) or isinstance(final, list):
            a, b = as_list(ai), as_list(final)
            if len(a) == 1 and len(b) <= 1:
                return f"{self.field(f)}: changed from {lab(a[0])} to {lab(b[0]) if b else 'None'}"
            return f"{self.field(f)}: {added_removed(a, b, lab)}"
        a = ai if isinstance(ai, str) else None
        b = final if isinstance(final, str) else None
        long = f == "short_desc_2000" or len(a or "") > 80 or len(b or "") > 80
        if a is None:
            what = "added" if long else f"set to {lab(b) if b is not None else 'None'}"
        elif b is None:
            what = "cleared" if long else f"cleared (was {lab(a)})"
        else:
            what = "edited" if long else f"{lab(a)} \u2192 {lab(b)}"
        return f"{self.field(f)}: {what}"


def added_removed(ai: list[str], final: list[str], label, key=lambda v: v) -> str:
    a, b = {key(x) for x in ai}, {key(x) for x in final}
    plus = [label(x) for x in final if key(x) not in a]
    minus = [label(x) for x in ai if key(x) not in b]
    if not plus and not minus:
        return "reordered"
    return "; ".join(p for p in (plus and f"added {', '.join(plus)}", minus and f"removed {', '.join(minus)}") if p)


def day(when) -> str:
    """CreationDate as YYYY-MM-DD (epoch milliseconds or a datetime, depending on the API version)."""
    if isinstance(when, (int, float)):
        return dt.datetime.fromtimestamp(when / 1000, dt.timezone.utc).date().isoformat()
    if isinstance(when, dt.datetime):
        return when.date().isoformat()
    return str(when)[:10] if when else "?"


def short(v, n=90) -> str:
    s = "(blank)" if v in (None, "", []) else json.dumps(v, ensure_ascii=False)
    return s if len(s) <= n else s[: n - 1] + "…"


def main() -> None:
    args = parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="replace")  # arrows and ellipses on legacy consoles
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

    labels = Labels()
    domains = Counter(r.get("resource_domain") or "(none)" for r in rows)
    types = Counter(r.get("item_type") or "(not an ArcGIS item)" for r in rows)
    fields, added, removed, swaps = Counter(), Counter(), Counter(), Counter()
    text_examples: dict[str, list[tuple]] = {}
    described: dict[int, list[str]] = {}
    no_change = 0
    for i, r in enumerate(rows):
        try:
            diff = json.loads(r.get("diff_json") or "{}")
        except ValueError:
            diff = {}
        if not isinstance(diff, dict):
            diff = {}
        if not diff:
            no_change += 1
        described[i] = []
        for field, change in diff.items():
            if not isinstance(change, dict):
                continue
            name = labels.field(field)
            fields[name] += 1
            ai, final = change.get("ai"), change.get("final")
            described[i].append(labels.describe(field, ai, final))
            if field != "keywords" and (isinstance(ai, list) or isinstance(final, list)):
                a, b = set(as_list(ai)), set(as_list(final))
                plus = sorted(labels.value(field, c) for c in b - a)
                minus = sorted(labels.value(field, c) for c in a - b)
                added.update(f"{name}: {c}" for c in plus)
                removed.update(f"{name}: {c}" for c in minus)
                swaps.update(f"{name}: {x} \u2192 {y}" for x in minus for y in plus)
            else:
                show = lambda v: labels.value(field, v) if isinstance(v, str) else v  # noqa: E731
                text_examples.setdefault(name, []).append((show(ai), show(final)))

    def table(title: str, counter: Counter) -> None:
        print(f"\n{title}")
        for key, n in counter.most_common(args.top):
            print(f"  {n:4}  {key}")

    table("By website", domains)
    table("By ArcGIS item type", types)
    table("Most-corrected fields", fields)
    print(f"  ({no_change} corrections changed no field; see their explanations)")
    table("Values most often added", added)
    table("Values most often removed", removed)
    table("Most common swaps (removed \u2192 added in the same correction)", swaps)

    print("\nSingle-value fields: recent before \u2192 after")
    for field, pairs in sorted(text_examples.items(), key=lambda kv: -len(kv[1])):
        print(f"  {field} ({len(pairs)})")
        for ai, final in pairs[:3]:
            print(f"    {short(ai)} \u2192 {short(final)}")

    print("\nRecent explanations")
    for i, r in enumerate(rows[: args.explanations]):
        when = r.get("CreationDate")
        date = day(when)
        print(f"  {date}  {r.get('resource_domain') or '-'}  {r.get('item_type') or ''}".rstrip())
        print(f"        Note: {short(r.get('explanation'), 300)}")
        for line in described.get(i) or ["No field changed"]:
            print(f"        - {line}")


if __name__ == "__main__":
    main()