"""Produce docs/schema/G4G v6.xlsx from docs/schema/G4G v5.xlsx (one-off, kept for traceability).

Run from the repo root:  python scripts/xlsform_v5_to_v6.py
Then regenerate the app's choice data:  python scripts/gen_codes.py

Sheet and column structure is preserved; only rows change. See docs/migration-v6.md for the rationale.
"""
from __future__ import annotations

import json
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "docs" / "schema" / "G4G v5.xlsx"
DST = ROOT / "docs" / "schema" / "G4G v6.xlsx"
COUNTRIES = ROOT / "scripts" / "data" / "world_countries_centroids.json"

# Placeholder until scripts/events-table/create_events_table.py has been run; replace with the printed URL.
EVENTS_URL = "https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/G4G_Events_public/FeatureServer/0"
GLIDE_REGEX = "^[A-Z]{2}-[0-9]{4}-[0-9]{6}-[A-Z]{3}$"

SURVEY_COLS = [
    "type", "name", "label", "hint", "appearance", "required", "readonly", "default", "calculation",
    "constraint", "constraint_message", "relevant", "bind::esri:fieldType", "bind::esri:fieldLength",
    "bind::esri:fieldAlias",
]

REGIONS = [
    ("Global or relevant to several regions", "Global, or relevant to countries in more than one region."),
    ("Relevant to several countries in Africa", "Relevant to several countries in Africa, but not to one country in particular."),
    ("Relevant to several countries in Asia", "Relevant to several countries in Asia, but not to one country in particular."),
    ("Relevant to several countries in Europe", "Relevant to several countries in Europe, but not to one country in particular."),
    ("Relevant to several countries in Latin America and the Caribbean", "Relevant to several countries in Latin America and the Caribbean, but not to one country in particular."),
    ("Relevant to several countries in Northern America", "Relevant to several countries in Northern America, but not to one country in particular."),
    ("Relevant to several countries in Oceania", "Relevant to several countries in Oceania, but not to one country in particular."),
]


def row(**kw) -> list:
    unknown = set(kw) - {c.replace("bind::esri:", "esri_") for c in SURVEY_COLS}
    assert not unknown, unknown
    return [kw.get(c.replace("bind::esri:", "esri_")) for c in SURVEY_COLS]


def glide_prefix_to_hazard(hazards: list[tuple[str, str]]) -> str:
    """Nested if() mapping the GLIDE two-letter prefix to the hzrd_type code (labels start with it)."""
    expr = "''"
    for code, label in reversed(hazards):
        prefix = label.split(" - ")[0].strip()
        expr = f"if(${{glide_prefix}}='{prefix}', '{code}', {expr})"
    return expr


def main() -> None:
    wb = openpyxl.load_workbook(SRC)
    survey, choices, settings = wb["survey"], wb["choices"], wb["settings"]
    assert [c.value for c in survey[1]] == SURVEY_COLS

    old = [list(r) for r in survey.iter_rows(min_row=2, max_col=len(SURVEY_COLS), values_only=True)]
    by_name = {r[1]: r for r in old if r[1]}
    hazards = [(r[1], r[2]) for r in choices.iter_rows(min_row=2, values_only=True) if r[0] == "hzrd_type"]

    rec = "${evt_record}"
    found = "${evt_found}='yes'"
    json_attr = lambda f: f'pulldata("@json", {rec}, "attributes.{f}")'

    drp_rows = [
        row(type="select_one yes_no", name="drp_YN",
            label="Is this resource part of the Disaster Response Program (DRP) resources?",
            hint="Yes if the resource was produced for, or is used by, the Disaster Response Program for a specific disaster event. A GLIDE number is then required.",
            required="yes"),
        row(type="begin group", name="grp_drp_event", label="Disaster event (DRP)", relevant="${drp_YN}='yes'"),
        row(type="text", name="glide_number", label="GLIDE number",
            hint="The GLIDE number of the disaster event, for example EQ-2023-000015-TUR (look it up at https://glidenumber.net). One per resource.",
            required="yes", constraint=f"regex(., '{GLIDE_REGEX}')",
            constraint_message="Use the GLIDE format XX-YYYY-NNNNNN-ISO, for example EQ-2023-000015-TUR.",
            esri_fieldLength=20),
        row(type="calculate", name="glide_prefix", calculation="substr(${glide_number}, 0, 2)", esri_fieldType="null"),
        row(type="calculate", name="evt_record", esri_fieldType="null",
            calculation=f"if(regex(${{glide_number}}, '{GLIDE_REGEX}'), pulldata(\"@layer\", \"getRecord\", \"{EVENTS_URL}\", concat(\"glide_number='\", ${{glide_number}}, \"'\")), '')"),
        row(type="calculate", name="evt_found", esri_fieldType="null",
            calculation=f"if(string-length({json_attr('glide_number')}) > 0, 'yes', 'no')"),
        row(type="note", name="evt_found_note", label="This event is already in the events registry. Its details are filled in below.",
            relevant=found),
        row(type="note", name="evt_new_note",
            label="This event is not in the events registry yet. Enter its details below; an administrator adds it to the registry.",
            relevant=f"regex(${{glide_number}}, '{GLIDE_REGEX}') and ${{evt_found}}='no'"),
        row(type="select_one hzrd_type", name="event_hzrd_type", label="Event hazard type",
            hint="Prefilled from the GLIDE number's two-letter hazard code.", appearance="autocomplete",
            required="yes", readonly=found,
            calculation=f"if({found}, {json_attr('hzrd_type')}, {glide_prefix_to_hazard(hazards)})",
            esri_fieldLength=50),
        row(type="text", name="event_name", label="Event name",
            hint="Plain English: hazard, place, month and year, for example 'Earthquake, Herat province, October 2025'.",
            required="yes", readonly=found, calculation=f"if({found}, {json_attr('event_name')}, '')",
            esri_fieldLength=255),
        row(type="date", name="event_start_date", label="Event start date",
            hint="Date of onset, or of the forecast trigger for anticipatory action.",
            required="yes", readonly=found,
            calculation=f"if({found}, date(int({json_attr('event_start_date')} div 86400000)), '')"),
        row(type="text", name="event_desc", label="Event description",
            hint="Two or three sentences: what happened, where, when, and the scale of impact.",
            appearance="multiline", required="yes", readonly=found,
            calculation=f"if({found}, {json_attr('event_desc')}, '')", esri_fieldLength=1000),
        row(type="end group"),
    ]

    region_row = list(by_name["region_country"])
    region_row[0] = "select_one region_country"
    region_row[4] = "autocomplete"
    region_row[11] = (region_row[11] or "").strip()
    location_row = list(by_name["resource_location"])
    location_row[8] = (
        "if(string-length(${region_country}) > 0, "
        "pulldata('region_country_centroids', 'location', 'name', ${region_country}), '0 0')"
    )

    hazard_rows = [
        row(type="begin group", name="grp_hazard_risk", label="Hazards and disaster risk management"),
        row(**dict(zip([c.replace("bind::esri:", "esri_") for c in SURVEY_COLS], by_name["hzrd_rlvnce"]))),
        row(type="select_multiple hzrd_type", name="hzrd_type", label="Select applicable hazard type(s)",
            hint="DRP resources are prefilled with the event's hazard; add any others the resource applies to.",
            appearance="minimal", required="yes", relevant="${hzrd_rlvnce}='select_own'",
            calculation="if(${drp_YN}='yes', ${event_hzrd_type}, '')", esri_fieldLength=3000),
        row(**dict(zip([c.replace("bind::esri:", "esri_") for c in SURVEY_COLS], by_name["drm_rlvnce"]))),
        row(type="select_multiple drm_phase", name="drm_phase", label="Select applicable DRM phases",
            appearance="minimal", required="yes", relevant="${drm_rlvnce}='select_own'",
            esri_fieldLength=500, esri_fieldAlias="DRM phase"),
        row(type="end group"),
    ]
    hazard_rows[1][8] = (
        "if(${drp_YN}='yes' and string-length(${event_hzrd_type}) > 0, 'select_own', '')"
    )

    hub_rows = [
        row(type="begin group", name="grp_priority_visibility", label="Priority and hub visibility (optional)"),
        row(type="select_one priority", name="priority", label="Priority",
            hint="Optional. Leave blank unless the resource should be featured or de-emphasised."),
        row(type="select_one yes_no", name="npoHub_visibility", label="Appears on Nonprofit Hub"),
        row(type="select_one yes_no", name="humHub_visibility", label="Appears on Humanitarian Hub"),
        row(type="select_one yes_no", name="susdevHub_visibility", label="Appears on Sustainable Development Hub"),
        row(type="select_one yes_no", name="salamaHub_visibility", label="Appears on SALAMA"),
        row(type="select_one yes_no", name="drpHub_visibility", label="Appears on DRP Hub",
            hint="Set to Yes automatically for DRP resources.", readonly="${drp_YN}='yes'",
            calculation="if(${drp_YN}='yes', 'yes', '')"),
        row(type="end group"),
    ]

    skip = {"contact_name", "contact_email", "event_id", "event_name", "event_start_date", "event_desc",
            "hzrd_rlvnce", "hzrd_type_input", "hzrd_type", "drm_rlvnce", "drm_phase_input", "drm_phase",
            "priority", "npoHub_visibility", "humHub_visibility", "susdevHub_visibility",
            "salamaHub_visibility", "drpHub_visibility"}
    new: list[list] = []
    i = 0
    while i < len(old):
        r = old[i]
        t, name = r[0], r[1]
        if t is None and name is None:
            i += 1
            continue
        if t == "begin group" and name == "grp_hazard_risk":
            depth = 0
            while True:  # skip the whole v5 hazard group
                tt = old[i][0]
                depth += 1 if tt == "begin group" else -1 if tt == "end group" else 0
                i += 1
                if depth == 0:
                    break
            new.extend(hazard_rows)
            continue
        if name in skip:
            i += 1
            continue
        if name == "resource_url":
            new.append(r)
            new.extend(drp_rows)
        elif name == "region_country":
            new.append(region_row)
        elif name == "resource_location":
            new.append(location_row)
        elif t == "end group" and old[i - 1][1] == "drpHub_visibility":
            pass  # the v5 resource-tags group closed after the hub fields; closed earlier below
        elif t == "end group" and new and new[-1][1] == "capabilities":
            new.append(r)  # close grp_arcgis_capabilities
            new.append(row(type="end group"))  # close grp_resource_tags
            new.extend(hub_rows)
            i += 1
            # v5 placed priority + hub fields and a closing end group here; they are skipped/replaced.
            continue
        else:
            new.append(r)
        i += 1

    # Fresh layer (ADR-0006): every text field gets an explicit length, so the first publish is right.
    # Multi-select lengths above already exceed the longest possible all-codes value.
    explicit_lengths = {"resource_name": 255, "resource_url": 2000, "organization": 255,
                        "region_country": 255, "thumbnailURL": 2000}
    i_len = SURVEY_COLS.index("bind::esri:fieldLength")
    for r in new:
        if r[1] in explicit_lengths:
            r[i_len] = explicit_lengths[r[1]]

    # Provenance of records copied from the v5 layer (docs/migration-v6.md). Blank for new submissions.
    new += [
        row(type="hidden", name="legacy_objectid", label="Legacy object ID",
            esri_fieldType="esriFieldTypeInteger", esri_fieldAlias="Legacy object ID (v5)"),
        row(type="hidden", name="legacy_created", label="Legacy created date",
            esri_fieldType="esriFieldTypeDate", esri_fieldAlias="Originally submitted (v5)"),
        row(type="hidden", name="legacy_creator", label="Legacy creator",
            esri_fieldLength=128, esri_fieldAlias="Original submitter (v5)"),
    ]
    # Sanity: groups balance and no dropped names leak back in.
    depth = 0
    for r in new:
        depth += 1 if r[0] == "begin group" else -1 if r[0] == "end group" else 0
        assert depth >= 0, r
    assert depth == 0, depth
    names = [r[1] for r in new if r[1]]
    assert len(names) == len(set(names)), [n for n in names if names.count(n) > 1]
    for gone in ("contact_name", "contact_email", "event_id", "hzrd_type_input", "drm_phase_input"):
        assert gone not in names

    survey.delete_rows(2, survey.max_row)
    for r in new:
        survey.append(r)

    # ---- choices ----
    crow = [list(r) for r in choices.iter_rows(min_row=2, max_col=4, values_only=True) if any(r)]
    countries = json.loads(COUNTRIES.read_text(encoding="utf-8"))
    out: list[list] = []
    priority_done = region_done = False
    for list_name, name, label, definition in crow:
        if list_name in ("region", "country_region"):
            if not region_done:
                out += [["region_country", lbl, lbl, d] for lbl, d in REGIONS]
                out += [["region_country", c["name"], c["name"], None] for c in countries]
                region_done = True
            continue
        if list_name == "priority":
            if not priority_done:
                out += [
                    ["priority", "featured", "Featured resource",
                     "A flagship resource to promote first: high quality, broadly useful and current. Hubs and Sal may surface it ahead of others."],
                    ["priority", "standard", "A resource but not the most important",
                     "A solid, useful resource that is listed normally but not promoted ahead of others."],
                    ["priority", "general", "General / low importance resource",
                     "Background or niche material kept for completeness; shown after featured and standard resources."],
                ]
                priority_done = True
            continue
        if list_name == "sdgs" and name == "sdg_13":
            label = label.replace("[b]", "").strip()
        if list_name == "topic_relevance":
            label, definition = {
                "none": ("Not relevant to any of the below",
                         "Not about this topic. The values field stays empty and the resource is excluded from every filter on this facet."),
                "all": ("Generic: cross-cutting and applicable to all of the below",
                        "Truly generic: about this topic in general and applicable to any value. The values field stays empty, so the resource does not appear in filters on a specific value; it can be retrieved as generic through this relevance field."),
                "select_own": ("Specifically relevant to a subset of the below",
                               "Specific: only the chosen values are stored and the resource appears in filters for those values. Choose this even when the resource applies to several values."),
            }[name]
        if list_name == "generic_yn":
            definition = {
                "yes": "Truly generic: useful for every value. The values question is skipped and the field stays empty, so the resource does not appear in filters on a specific value; it can be retrieved as generic through this field.",
                "no": "Specific, including resources relevant to several values. The values question appears and the chosen values are stored.",
            }[name]
        out.append([list_name, name, label, definition])

    choices.delete_rows(2, choices.max_row)
    for r in out:
        choices.append(r)

    # ---- settings ----
    hdr = [c.value for c in settings[1]]
    settings.cell(row=2, column=hdr.index("version") + 1, value="v6")

    wb.save(DST)
    print(f"wrote {DST.relative_to(ROOT)}: {len(new)} survey rows, {len(out)} choices")


if __name__ == "__main__":
    main()
