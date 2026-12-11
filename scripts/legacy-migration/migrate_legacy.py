"""One-time migration of the legacy "GIS 4 Good" catalog into the v6 layer (ADR-0009, migration-v6.md section 5).

Two separate steps; a person reviews the spreadsheet in between.

  review   Read the legacy records (read-only), map the fields shared with v6 deterministically, ask
           /api/extract only for the new or unmappable v6 fields, and write a review spreadsheet:
           one row per record with the proposed value, the mapped value, the AI-suggested value,
           flags for the reviewer and the source objectid/GlobalID. Nothing is written to ArcGIS.

  load     Read the reviewed spreadsheet and add the rows marked load = yes to the v6 source layer,
           copying each record's thumbnail attachment from the legacy layer (keyword "thumbnail").
           Without --apply it only validates the spreadsheet offline and prints what it would add.
           Run it with --apply only after the catalog owner has approved the reviewed file.

The legacy layer is never written to. Contact fields (contact_name, contact_email) are never read.

Usage (ArcGIS Pro's Python; the local app must be running for the AI pass, see README.md):
    python migrate_legacy.py review --pro --limit 5 --out review.xlsx
    python migrate_legacy.py review --input legacy_export.csv --out review.xlsx
    python migrate_legacy.py review --pro --no-ai --out review.xlsx
    python migrate_legacy.py load --review review.xlsx                 # offline dry run
    python migrate_legacy.py load --review review.xlsx --pro --apply   # writes to the v6 layer
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import math
import re
import sys
import tempfile
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Iterable

ROOT = Path(__file__).resolve().parents[2]
CHOICES_TS = ROOT / "shared" / "choices.generated.ts"
CENTROIDS_CSV = ROOT / "docs" / "schema" / "media" / "region_country_centroids.csv"

LEGACY_ITEM = "521b72274c734fb696ff62ad17d361d6"
LEGACY_URL = ("https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/"
              "service_d9e8f948b8464845a273e610041bcd4e/FeatureServer/0")
V6_URL = ("https://services.arcgis.com/LG9Yn2oFqZi5PnO5/arcgis/rest/services/"
          "service_ae106f138c834db8afc44b2ecf66f667/FeatureServer/0")
EXTRACT_URL = "http://127.0.0.1:7071/api/extract"

# Legacy fields read. Contact fields, short_desc, existing_url, duplicate_warn, service_type and the
# creation/edit fields are deliberately not read (migration-v6.md section 5).
LEGACY_FIELDS = [
    "objectid", "globalid", "resource_type", "resource_name", "resource_url", "short_desc_2000",
    "drm_rlvnce", "drm_broad_type", "risk_type", "preparedness_type", "response_type", "recovery_type",
    "hzrd_rlvnce", "hzrd_type", "dev_prgrm_rlvnce", "dev_prgrm_cycle", "sdg_rlvnce", "sdg",
    "sptl_analytics_rlvnce", "sptl_analytics_broad_type", "info_mgmnt_phase", "mission_sector_rlvnce",
    "mission_sector_broad_type", "mission_sector_environment", "mission_sector_health",
    "mission_sector_humanitarian", "mission_sector_int_dev", "mission_sector_society", "capabilities",
    "npoHub_visibility", "humHub_visibility", "susdevHub_visibility", "salamaHub_visibility",
    "drpHub_visibility", "region_country", "organization", "publication_yr", "public_YN", "status",
    "data_type", "hum_sector_rlvnce", "mission_sector_hum_input", "thumbnailURL",
]

USE_CASE_FIELDS = {c: f"use_case_{c}" for c in ("describe", "monitor", "assess", "plan", "act", "engage")}
SECTOR_FIELDS = {
    "conservation_environment": "mission_sector_environment",
    "health": "mission_sector_health",
    "humanitarian": "mission_sector_humanitarian",
    "int_dev": "mission_sector_int_dev",
    "society": "mission_sector_society",
}
HUBS = ["npoHub_visibility", "humHub_visibility", "susdevHub_visibility", "salamaHub_visibility", "drpHub_visibility"]

# v6 fields written by the load, in review-sheet order, with the XLSForm choice list each one uses.
V6_FIELDS: dict[str, str | None] = {
    "resource_type": "resource_type", "resource_name": None, "resource_url": None,
    "drp_YN": "yes_no", "glide_number": None, "short_desc_2000": None,
    "resource_format": "resource_format", "keywords": None, "region_country": "region_country",
    "organization": None, "publication_yr": None, "public_YN": "yes_no", "status": "status",
    "data_type": "data_type", "use_case_generic": "generic_yn", "use_case_broad": "use_case_broad",
    "use_case_describe": "uc_describe", "use_case_monitor": "uc_monitor", "use_case_assess": "uc_assess",
    "use_case_plan": "uc_plan", "use_case_act": "uc_act", "use_case_engage": "uc_engage",
    "mission_sector_generic": "generic_yn", "mission_sector_broad_type": "sector_broad_type",
    "mission_sector_environment": "environment", "mission_sector_health": "health",
    "mission_sector_humanitarian": "humanitarian", "mission_sector_int_dev": "int_dev",
    "mission_sector_society": "society", "hzrd_rlvnce": "topic_relevance", "hzrd_type": "hzrd_type",
    "drm_rlvnce": "topic_relevance", "drm_phase": "drm_phase", "sdg": "sdgs",
    "info_mgmnt_phase": "info_mgmnt_phase", "sptl_analytics_broad_type": "sptl_analytics_broad_type",
    "capabilities": "arcgis_capabilities", "priority": "priority",
    **{h: "yes_no" for h in HUBS},
    "thumbnailURL": None,
}
MULTI = {
    "resource_format", "data_type", "use_case_broad", *USE_CASE_FIELDS.values(), "mission_sector_broad_type",
    *SECTOR_FIELDS.values(), "hzrd_type", "drm_phase", "sdg", "info_mgmnt_phase", "sptl_analytics_broad_type",
    "capabilities",
}
# Required v6 text/single fields (shared/validate.ts) that the AI pass fills when the legacy record is blank.
REQUIRED_TEXT = ["resource_type", "resource_name", "short_desc_2000", "region_country", "organization", "publication_yr"]

# migration-v6.md section 5: legacy DRM subsets and development cycle -> v6 use case (cluster, code).
USE_CASE_MAP: dict[str, dict[str, tuple[str, str]]] = {
    "risk_type": {
        "assess_hazards": ("assess", "assess_hazard"),
        "assess_exposure": ("assess", "assess_exposure_vulnerability"),
        "predict_impact": ("assess", "predict_impact"),
        "identify_mitigation": ("plan", "identify_mitigation"),
        "risk_education": ("engage", "raise_awareness"),
        "monitor_hazards": ("monitor", "monitor_hazard_conditions"),
    },
    "preparedness_type": {
        "forecast_hazard_events": ("monitor", "monitor_hazard_conditions"),
        "warning": ("act", "issue_alerts"),
        "alert": ("act", "issue_alerts"),
        "design_response": ("plan", "design_intervention"),
        "emergency_prep": ("plan", "design_intervention"),
        "mobilise_resources": ("plan", "allocate_resources"),
    },
    "response_type": {
        "situational_awareness": ("act", "coordinate_actors"),
        "assess_needs": ("assess", "assess_needs"),
        "assess_damage": ("assess", "assess_damage"),
        "assign_resources": ("act", "dispatch_resources"),
        "monitor_resources": ("monitor", "monitor_operations"),
        "register_responders": ("act", "coordinate_actors"),
        "register_people": ("act", "register_people_assets"),
    },
    "recovery_type": {
        "build_resilience": ("plan", "identify_mitigation"),
        "monitor_progress": ("monitor", "monitor_progress"),
        "reconstruction": ("plan", "design_intervention"),
        "debris": ("act", "manage_service_delivery"),
    },
    "dev_prgrm_cycle": {
        "understand_situation": ("describe", "map_area_profile"),
        "define_gaps": ("assess", "assess_needs"),
        "design_program": ("plan", "design_intervention"),
        "monitor_implementation": ("monitor", "monitor_progress"),
        "evaluate_impact": ("assess", "evaluate_outcomes"),
    },
}
DRM_SUBSETS = ["risk_type", "preparedness_type", "response_type", "recovery_type"]
UNDERSTAND_RISK = {"assess_hazards", "assess_exposure", "predict_impact", "monitor_hazards"}
MITIGATE_RISK = {"identify_mitigation", "risk_education"}
REGION_RENAMES = {
    "Relevant to several countries in North America": "Relevant to several countries in Northern America",
}
REQUIRED_ON_LOAD = ("resource_type", "resource_name", "resource_url", "drp_YN", "short_desc_2000", "resource_format",
                    "region_country", "organization", "publication_yr", "public_YN", "status", "use_case_generic",
                    "mission_sector_generic", "hzrd_rlvnce", "drm_rlvnce", "info_mgmnt_phase", "capabilities")


# ---------------------------------------------------------------------------------------------------
# v6 vocabularies (generated from the XLSForm by scripts/gen_codes.py)

def load_choice_codes(path: Path = CHOICES_TS) -> dict[str, list[str]]:
    lists: dict[str, list[str]] = {}
    current: list[str] | None = None
    for line in path.read_text(encoding="utf-8").splitlines():
        m = re.match(r'^  "(\w+)": \[', line)
        if m:
            current = lists.setdefault(m.group(1), [])
            continue
        if current is not None:
            if line.startswith("  ],"):
                current = None
            else:
                code = re.search(r'code: "([^"]+)"', line)
                if code:
                    current.append(code.group(1))
    return lists


def load_field_lengths(path: Path = CHOICES_TS) -> dict[str, int]:
    block = path.read_text(encoding="utf-8").split("FIELD_LENGTHS", 1)[1].split("};", 1)[0]
    return {k: int(v) for k, v in re.findall(r"(\w+): (\d+)", block)}


def load_centroids(path: Path = CENTROIDS_CSV) -> dict[str, tuple[float, float]]:
    """region_country label -> (lon, lat). The CSV stores "lat lon" for Survey123 pulldata()."""
    out: dict[str, tuple[float, float]] = {}
    with path.open(encoding="utf-8", newline="") as fh:
        for row in csv.DictReader(fh):
            lat, lon = (float(x) for x in row["location"].split())
            out[row["name"]] = (lon, lat)
    return out


def is_multi_country(label: str | None) -> bool:
    return bool(label) and (label.startswith("Relevant to several") or label.startswith("Global"))


# ---------------------------------------------------------------------------------------------------
# Deterministic mapping

def codes(value: Any) -> list[str]:
    """A multi-select ("a,b" or a list) as a de-duplicated list, order kept."""
    if value is None:
        return []
    parts = [str(v) for v in value] if isinstance(value, (list, tuple)) else str(value).split(",")
    out: list[str] = []
    for p in parts:
        p = p.strip()
        if p and p not in out:
            out.append(p)
    return out


def text(value: Any) -> str | None:
    if value is None:
        return None
    s = str(value).strip()
    return s or None


def iso_date(value: Any) -> str | None:
    """Dates arrive as epoch milliseconds (REST), datetimes (openpyxl) or strings (CSV export)."""
    if value in (None, ""):
        return None
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if math.isnan(value):
            return None
        return dt.datetime.fromtimestamp(value / 1000, tz=dt.timezone.utc).date().isoformat()
    if isinstance(value, dt.datetime):
        return value.date().isoformat()
    if isinstance(value, dt.date):
        return value.isoformat()
    s = str(value).strip()
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})", s)
    if m:
        return m.group(0)
    m = re.match(r"^(\d{1,2})/(\d{1,2})/(\d{4})", s)  # Survey123 CSV export: M/D/YYYY
    if m:
        return f"{m.group(3)}-{int(m.group(1)):02d}-{int(m.group(2)):02d}"
    m = re.match(r"^(\d{4})$", s)
    return f"{m.group(1)}-01-01" if m else None


class Mapping:
    """The v6 values proposed for one legacy record, plus what the AI pass should fill or be compared on."""

    def __init__(self) -> None:
        self.values: dict[str, Any] = {f: [] if f in MULTI else None for f in V6_FIELDS}
        self.ai_fill: set[str] = {"resource_format", "keywords"}  # new in v6, no legacy source
        self.compare: set[str] = set()  # mapped value kept; flag when the AI suggests something else
        self.flags: list[str] = []

    def flag(self, msg: str) -> None:
        if msg not in self.flags:
            self.flags.append(msg)


def map_record(a: dict[str, Any], vocab: dict[str, list[str]], centroids: dict[str, tuple[float, float]]) -> Mapping:
    m = Mapping()
    v = m.values

    # Carried unchanged
    for f in ("resource_type", "resource_name", "resource_url", "short_desc_2000", "organization",
              "public_YN", "status", "thumbnailURL", *HUBS):
        v[f] = text(a.get(f))
    v["publication_yr"] = iso_date(a.get("publication_yr"))
    v["data_type"] = codes(a.get("data_type"))
    v["sdg"] = codes(a.get("sdg"))
    v["sptl_analytics_broad_type"] = codes(a.get("sptl_analytics_broad_type"))
    if a.get("sdg_rlvnce") == "all" and v["sdg"]:
        m.flag("SDGs: legacy 'all' wrote every SDG; kept (blank them if none really applies).")
    if a.get("sptl_analytics_rlvnce") == "all" and v["sptl_analytics_broad_type"]:
        m.flag("Spatial analytics: legacy 'all' wrote every code; kept (blank them if none really applies).")

    # Region / country is stored as the label (ADR-0002)
    region = text(a.get("region_country"))
    v["region_country"] = REGION_RENAMES.get(region, region) if region else None

    # DRP: legacy records are not DRP resources unless a reviewer adds one.
    v["drp_YN"] = "no"
    if a.get("drpHub_visibility") == "yes" or a.get("hzrd_rlvnce") == "select_own":
        m.flag("DRP: hazard-specific or on the DRP Hub; set drp_YN = yes (and a GLIDE number if known) if it is a DRP resource.")

    # Capabilities
    legacy_caps = codes(a.get("capabilities"))
    caps: list[str] = []
    for c in legacy_caps:
        caps.extend(["analytics", "ai"] if c == "analytics_ai" else [c])
    v["capabilities"] = codes(caps)
    if "analytics_ai" in legacy_caps:
        m.compare.add("capabilities")
        m.flag("Capabilities: legacy analytics_ai became analytics + ai; keep ai only if it uses machine learning.")

    v["info_mgmnt_phase"] = [c for c in codes(a.get("info_mgmnt_phase")) if c != "collaboration_engagement"]

    _map_mission_sector(a, v, m)
    _map_hazard_drm(a, v, m)
    _map_use_cases(a, v, m)

    # Required values the legacy record lacks go to the AI pass.
    for f in REQUIRED_TEXT:
        if not v[f]:
            m.ai_fill.add(f)
            m.flag(f"{f}: blank in the legacy record; AI suggestion used.")
    for f in ("info_mgmnt_phase", "capabilities"):
        if not v[f]:
            m.ai_fill.add(f)
            m.flag(f"{f}: no v6 value after mapping; AI suggestion used.")

    _drop_unknown_codes(v, m, vocab, centroids)
    return m


def _map_mission_sector(a: dict[str, Any], v: dict[str, Any], m: Mapping) -> None:
    gate = a.get("mission_sector_rlvnce")
    broad = ["conservation_environment" if c == "environment" else c for c in codes(a.get("mission_sector_broad_type"))]
    subsets = {f: codes(a.get(f)) for f in SECTOR_FIELDS.values()}
    hum_extra = codes(a.get("mission_sector_hum_input"))
    if hum_extra:
        subsets["mission_sector_humanitarian"] = codes(subsets["mission_sector_humanitarian"] + hum_extra)
        if "humanitarian" not in broad:
            broad.append("humanitarian")

    if gate == "all":
        v["mission_sector_generic"] = "yes"  # generic = blank values (ADR-0004)
        return
    if gate == "none" or not (broad or any(subsets.values())):
        m.ai_fill.update(["mission_sector_generic", "mission_sector_broad_type", *SECTOR_FIELDS.values()])
        m.flag("Mission sector: none recorded in the legacy record (v6 has no 'not relevant'); AI suggestion used.")
        return

    v["mission_sector_generic"] = "no"
    env = subsets["mission_sector_environment"]
    if "agriculture_fishing_forestry" in env:
        env.remove("agriculture_fishing_forestry")
        subsets["mission_sector_int_dev"] = codes(subsets["mission_sector_int_dev"] + ["agriculture_rural"])
        if "int_dev" not in broad:
            broad.append("int_dev")
    if "conservation" in env:
        env[env.index("conservation")] = "biodiversity_species"
        subsets["mission_sector_environment"] = codes(env)
        m.compare.add("mission_sector_environment")
        m.flag("Environment: legacy 'conservation' became biodiversity_species; use protected_areas if that fits better.")
    if "health" in subsets["mission_sector_health"]:
        subsets["mission_sector_health"] = [c for c in subsets["mission_sector_health"] if c != "health"]
        m.flag("Health: the legacy catch-all 'health' sub-sector no longer exists; check the v6 health sub-sectors.")
    if a.get("hum_sector_rlvnce") == "all":
        subsets["mission_sector_humanitarian"] = []
        m.flag("Humanitarian: legacy 'all humanitarian sub-sectors'; v6 needs specific ones.")

    if not broad:
        broad = [s for s, f in SECTOR_FIELDS.items() if subsets[f]]
    # Every chosen sector needs at least one sub-sector in v6; empty ones go to the AI pass.
    for sector in broad:
        f = SECTOR_FIELDS.get(sector)
        if f and not subsets[f]:
            m.ai_fill.add(f)
            m.flag(f"{f}: sector chosen without a v6 sub-sector; AI suggestion used.")
    v["mission_sector_broad_type"] = broad
    v.update(subsets)


def _map_hazard_drm(a: dict[str, Any], v: dict[str, Any], m: Mapping) -> None:
    hz = a.get("hzrd_rlvnce")
    if hz in ("all", "none", "select_own"):
        v["hzrd_rlvnce"] = hz
        v["hzrd_type"] = codes(a.get("hzrd_type")) if hz == "select_own" else []
        if hz == "select_own" and not v["hzrd_type"]:
            m.ai_fill.add("hzrd_type")
            m.flag("Hazards: 'select_own' without hazard types; AI suggestion used.")
    else:
        v["hzrd_rlvnce"], v["hzrd_type"] = "none", []
        m.compare.update(["hzrd_rlvnce", "hzrd_type"])
        m.flag("Hazards: never asked in the legacy form; set to none.")

    drm = a.get("drm_rlvnce")
    if drm in ("all", "none"):
        v["drm_rlvnce"], v["drm_phase"] = drm, []
    elif drm == "select_own":
        v["drm_rlvnce"] = "select_own"
        phases: list[str] = []
        risk = set(codes(a.get("risk_type")))
        for b in codes(a.get("drm_broad_type")):
            if b == "risk_mitigation":
                if risk & UNDERSTAND_RISK or not risk:
                    phases.append("understand_risk")
                if risk & MITIGATE_RISK:
                    phases.append("mitigate_risk")
            else:
                phases.append(b)
        v["drm_phase"] = codes(phases)
        if not v["drm_phase"]:
            m.ai_fill.add("drm_phase")
            m.flag("DRM: 'select_own' without phases; AI suggestion used.")
    else:
        v["drm_rlvnce"], v["drm_phase"] = "none", []
        m.compare.update(["drm_rlvnce", "drm_phase"])
        m.flag("DRM: never asked in the legacy form; set to none.")


def _map_use_cases(a: dict[str, Any], v: dict[str, Any], m: Mapping) -> None:
    derived: dict[str, list[str]] = {c: [] for c in USE_CASE_FIELDS}
    # The legacy 'all' gates wrote every code, so their subsets say nothing specific.
    sources = DRM_SUBSETS[:] if a.get("drm_rlvnce") != "all" else []
    dev_all = a.get("dev_prgrm_rlvnce") == "all"
    if not dev_all:
        sources.append("dev_prgrm_cycle")
    for src in sources:
        for c in codes(a.get(src)):
            hit = USE_CASE_MAP[src].get(c)
            if hit and hit[1] not in derived[hit[0]]:
                derived[hit[0]].append(hit[1])
    if "response_type" in sources and "situational_awareness" in codes(a.get("response_type")):
        m.flag("Use cases: legacy situational_awareness became coordinate_actors; check it.")

    if any(derived.values()):
        v["use_case_generic"] = "no"
        v["use_case_broad"] = [c for c in USE_CASE_FIELDS if derived[c]]
        for c, f in USE_CASE_FIELDS.items():
            v[f] = derived[c]
        m.compare.update(["use_case_broad", *USE_CASE_FIELDS.values()])
        if dev_all:
            m.flag("Use cases: legacy development cycle was 'all'; derived from DRM only. Consider use_case_generic = yes.")
    elif dev_all:
        v["use_case_generic"] = "yes"  # generic = blank values (ADR-0004)
        m.compare.add("use_case_generic")
        m.flag("Use cases: legacy development cycle was 'all'; proposed use_case_generic = yes.")
    else:
        m.ai_fill.update(["use_case_generic", "use_case_broad", *USE_CASE_FIELDS.values()])


def _drop_unknown_codes(v: dict[str, Any], m: Mapping, vocab: dict[str, list[str]],
                        centroids: dict[str, tuple[float, float]]) -> None:
    for f, list_name in V6_FIELDS.items():
        if list_name is None or v[f] in (None, [], ""):
            continue
        allowed = set(centroids) if list_name == "region_country" else set(vocab.get(list_name, []))
        if f in MULTI:
            bad = [c for c in v[f] if c not in allowed]
            if bad:
                v[f] = [c for c in v[f] if c in allowed]
                m.flag(f"{f}: dropped codes not in v6: {', '.join(bad)}.")
                if not v[f]:
                    m.ai_fill.add(f)
        elif v[f] not in allowed:
            m.flag(f"{f}: '{v[f]}' is not a v6 value; AI suggestion used.")
            v[f] = None
            m.ai_fill.add(f)


# ---------------------------------------------------------------------------------------------------
# AI pass and proposed values

def ai_value(draft: dict[str, Any] | None, field: str) -> Any:
    if not draft:
        return [] if field in MULTI else None
    val = draft.get(field)
    return codes(val) if field in MULTI else text(val)


def same(a: Any, b: Any) -> bool:
    if isinstance(a, list) or isinstance(b, list):
        return set(a or []) == set(b or [])
    return (a or None) == (b or None)


def finalize(m: Mapping, draft: dict[str, Any] | None, vocab: dict[str, list[str]],
             centroids: dict[str, tuple[float, float]]) -> dict[str, Any]:
    """Proposed v6 values: the mapped value, or the AI suggestion for the fields the mapping sends to AI."""
    final = {k: (list(x) if isinstance(x, list) else x) for k, x in m.values.items()}
    if draft is None:
        if m.ai_fill:
            m.flag("AI pass not run or failed: fill " + ", ".join(sorted(m.ai_fill)) + " by hand.")
        return final
    for f in m.ai_fill:
        final[f] = ai_value(draft, f)
    # Keep the gate semantics consistent (ADR-0004) after mixing mapped and AI values.
    if final.get("use_case_generic") == "yes":
        for f in ("use_case_broad", *USE_CASE_FIELDS.values()):
            final[f] = []
    if final.get("mission_sector_generic") == "yes":
        for f in ("mission_sector_broad_type", *SECTOR_FIELDS.values()):
            final[f] = []
    for g, f in (("hzrd_rlvnce", "hzrd_type"), ("drm_rlvnce", "drm_phase")):
        if final.get(g) != "select_own":
            final[f] = []
    for f in sorted(m.compare):
        if not same(final[f], ai_value(draft, f)):
            m.flag(f"{f}: AI suggests {fmt(ai_value(draft, f)) or 'blank'}.")
    check = Mapping()
    check.values = final
    _drop_unknown_codes(final, check, vocab, centroids)
    for msg in check.flags:
        m.flag("AI " + msg)
    return final


def location(final: dict[str, Any], legacy_xy: tuple[float, float] | None,
             centroids: dict[str, tuple[float, float]], m: Mapping) -> tuple[float | None, float | None, str]:
    """Country records keep their legacy point; multi-country values use the region centroid (ADR-0002)."""
    label = final.get("region_country")
    has_point = legacy_xy is not None and not (abs(legacy_xy[0]) < 1e-9 and abs(legacy_xy[1]) < 1e-9)
    if label and not is_multi_country(label) and has_point:
        return legacy_xy[0], legacy_xy[1], "legacy point"
    if label in centroids:
        x, y = centroids[label]
        if not is_multi_country(label):
            m.flag("Location: no legacy point; using the country centroid.")
        return x, y, "region/country centroid"
    if has_point:
        return legacy_xy[0], legacy_xy[1], "legacy point"
    m.flag("Location: no region_country and no legacy point; set region_country, x and y.")
    return None, None, "missing"


def fmt(value: Any) -> str:
    if isinstance(value, list):
        return ",".join(value)
    return "" if value is None else str(value)


# ---------------------------------------------------------------------------------------------------
# Review: read, map, AI pass, spreadsheet

def read_legacy_layer(gis: Any, url: str | None, where: str, limit: int | None) -> list[dict[str, Any]]:
    from arcgis.features import FeatureLayer
    layer = FeatureLayer(url, gis) if url else gis.content.get(LEGACY_ITEM).layers[0]
    fs = layer.query(where=where, out_fields=",".join(LEGACY_FIELDS), order_by_fields="objectid",
                     return_geometry=True, out_sr=4326)
    rows = []
    for feat in fs.features[:limit] if limit else fs.features:
        g = feat.geometry or {}
        xy = (g["x"], g["y"]) if g.get("x") is not None and g.get("y") is not None else None
        rows.append({"attributes": dict(feat.attributes), "xy": xy})
    return rows


def read_legacy_file(path: Path, limit: int | None) -> list[dict[str, Any]]:
    """A CSV or XLSX export of the legacy layer (ArcGIS Online/Survey123 export: x and y in WGS84)."""
    if path.suffix.lower() in (".xlsx", ".xlsm"):
        import openpyxl
        ws = openpyxl.load_workbook(path, read_only=True, data_only=True).worksheets[0]
        it = ws.iter_rows(values_only=True)
        header = [str(h).strip() if h is not None else "" for h in next(it)]
        records = [dict(zip(header, r)) for r in it]
    else:
        with path.open(encoding="utf-8-sig", newline="") as fh:
            records = list(csv.DictReader(fh))
    keys = {k.lower(): k for k in (records[0].keys() if records else [])}
    out = []
    for r in records:
        attrs = {f: r.get(keys.get(f.lower(), f)) for f in LEGACY_FIELDS}
        attrs = {k: (None if val == "" else val) for k, val in attrs.items()}
        x, y = r.get(keys.get("x", "x")), r.get(keys.get("y", "y"))
        try:
            xy = (float(x), float(y)) if x not in (None, "") and y not in (None, "") else None
        except (TypeError, ValueError):
            xy = None
        if any(val is not None for val in attrs.values()):
            out.append({"attributes": attrs, "xy": xy})
    return out[:limit] if limit else out


def extract(url: str | None, endpoint: str, timeout: float = 120) -> tuple[dict[str, Any] | None, str | None]:
    """Call the app's /api/extract: the same prompt, ArcGIS item path and rules as the review form."""
    if not url:
        return None, "no URL"
    body = json.dumps({"url": url}).encode("utf-8")
    for attempt in range(3):
        req = urllib.request.Request(endpoint, data=body, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8")).get("draft"), None
        except urllib.error.HTTPError as e:
            if e.code in (429, 503) and attempt < 2:
                time.sleep(5 * (attempt + 1))
                continue
            return None, {502: "the page could not be read", 400: "the URL was rejected"}.get(e.code, f"HTTP {e.code}")
        except (urllib.error.URLError, TimeoutError) as e:
            return None, f"extract endpoint unreachable ({getattr(e, 'reason', e)})"
    return None, "rate limited"


def build_review(records: list[dict[str, Any]], endpoint: str | None, workers: int,
                 vocab: dict[str, list[str]], centroids: dict[str, tuple[float, float]]) -> list[dict[str, Any]]:
    lengths = load_field_lengths()
    mapped = [(r, map_record(r["attributes"], vocab, centroids)) for r in records]

    def run(item: tuple[dict[str, Any], Mapping]) -> tuple[dict[str, Any] | None, str | None]:
        if endpoint is None:
            return None, None
        return extract(text(item[0]["attributes"].get("resource_url")), endpoint)

    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        drafts = list(pool.map(run, mapped))

    rows = []
    for (rec, m), (draft, err) in zip(mapped, drafts):
        if err:
            m.flag(f"AI pass failed: {err}.")
        final = finalize(m, draft, vocab, centroids)
        x, y, src = location(final, rec["xy"], centroids, m)
        _, blocking = validate_row({**{f: fmt(val) for f, val in final.items()}, "x": x, "y": y},
                                   vocab, centroids, lengths)
        for msg in blocking:
            m.flag(f"Blocks load: {msg}.")
        a = rec["attributes"]
        rows.append({
            "source_objectid": a.get("objectid"), "source_globalid": a.get("globalid"),
            "final": final, "mapped": m.values,
            "ai": {f: ai_value(draft, f) for f in V6_FIELDS} if draft else None,
            "ai_filled": set(m.ai_fill) if draft else set(), "flags": m.flags,
            "x": x, "y": y, "location_source": src,
        })
        print(f"  objectid {a.get('objectid')}: {len(m.flags)} flag(s){' (AI failed)' if err else ''}", flush=True)
    return rows


def write_review(rows: list[dict[str, Any]], out: Path, source: str) -> None:
    import openpyxl
    from openpyxl.comments import Comment
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    yellow = PatternFill("solid", fgColor="FFF2CC")
    orange = PatternFill("solid", fgColor="FCE4D6")
    blue = PatternFill("solid", fgColor="D9E1F2")
    grey = PatternFill("solid", fgColor="EDEDED")
    fields = list(V6_FIELDS)
    lead = ["source_objectid", "source_globalid", "load", "flags"]
    header = (lead + fields + ["x", "y", "location_source"]
              + [f"{f}__mapped" for f in fields] + [f"{f}__ai" for f in fields])
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "review"
    ws.append(header)
    for i, h in enumerate(header, start=1):
        c = ws.cell(row=1, column=i)
        c.font = Font(bold=True)
        c.fill = grey if "__" in h else blue
    for r in rows:
        ws.append([r["source_objectid"], r["source_globalid"], None, "\n".join(f"- {f}" for f in r["flags"])]
                  + [fmt(r["final"][f]) for f in fields] + [r["x"], r["y"], r["location_source"]]
                  + [fmt(r["mapped"][f]) for f in fields]
                  + [fmt(r["ai"][f]) if r["ai"] else "" for f in fields])
        row = ws.max_row
        ws.cell(row=row, column=4).alignment = Alignment(wrap_text=True, vertical="top")
        for j, f in enumerate(fields):
            cell = ws.cell(row=row, column=len(lead) + 1 + j)
            if f in r["ai_filled"]:
                cell.fill = yellow
            elif r["ai"] and f != "keywords" and r["final"][f] not in (None, []) and not same(r["final"][f], r["ai"][f]):
                cell.fill = orange
                cell.comment = Comment(f"AI suggests: {fmt(r['ai'][f]) or '(blank)'}", "migrate_legacy")
    core = len(lead) + len(fields) + 3
    for i, h in enumerate(header, start=1):
        width = 70 if h == "flags" else 16 if i > core else min(40, max(12, len(h) + 2))
        ws.column_dimensions[get_column_letter(i)].width = width
    ws.freeze_panes = "E2"
    ws.auto_filter.ref = ws.dimensions

    lg = wb.create_sheet("legend")
    for line in [
        ["G4G legacy -> v6 migration review", ""],
        ["Source", source],
        ["Generated", dt.datetime.now().isoformat(timespec="seconds")],
        ["", ""],
        ["How to review", "Edit the proposed v6 values (blue headers), then set load = yes on each approved row. "
                          "The load step reads only the blue columns and ignores rows without load = yes."],
        ["load", "yes to load this row into the v6 layer; leave blank to skip it."],
        ["flags", "Decisions for a person, from the mapping rules in docs/migration-v6.md section 5."],
        ["<field>", "The proposed v6 value (what the load writes). Multi-selects are comma-separated codes."],
        ["Yellow cell", "From the AI suggestion: the field is new in v6 or the legacy value could not be mapped."],
        ["Orange cell", "Mapped from the legacy record, but the AI suggests something else (see the cell comment)."],
        ["x, y", "WGS84 point. Country records keep the legacy point; regions use the region centroid (ADR-0002)."],
        ["<field>__mapped", "The deterministic mapping of the legacy value (blank = nothing to map)."],
        ["<field>__ai", "What /api/extract suggests for the resource today (the same prompt as the app)."],
        ["Not carried", "contact_name, contact_email, short_desc, existing_url, duplicate_warn, service_type, "
                        "the *_rlvnce helpers, dev_prgrm_*, creator and creation date."],
    ]:
        lg.append(line)
    lg.column_dimensions["A"].width = 18
    lg.column_dimensions["B"].width = 110
    for c in lg["A"]:
        c.font = Font(bold=True)
    wb.save(out)


# ---------------------------------------------------------------------------------------------------
# Load: validate the reviewed spreadsheet, then (only with --apply) add rows and thumbnails

def read_review(path: Path) -> list[dict[str, Any]]:
    import openpyxl
    ws = openpyxl.load_workbook(path, data_only=True)["review"]
    it = ws.iter_rows(values_only=True)
    header = [str(h) if h is not None else "" for h in next(it)]
    rows = []
    for values in it:
        r = dict(zip(header, values))
        if str(r.get("load") or "").strip().lower() in ("yes", "y", "true", "1", "x"):
            rows.append(r)
    return rows


def validate_row(r: dict[str, Any], vocab: dict[str, list[str]], centroids: dict[str, tuple[float, float]],
                 lengths: dict[str, int]) -> tuple[dict[str, Any], list[str]]:
    """The attributes to add for one reviewed row, and the problems that block it."""
    attrs: dict[str, Any] = {}
    errors: list[str] = []
    for f, list_name in V6_FIELDS.items():
        raw = r.get(f)
        if f in MULTI:
            vals = codes(raw)
            bad = [c for c in vals if c not in set(vocab.get(list_name or "", []))]
            if bad:
                errors.append(f"{f}: unknown codes {', '.join(bad)}")
            attrs[f] = ",".join(vals) or None
        elif f == "publication_yr":
            attrs[f] = iso_date(raw)
        else:
            val = text(raw)
            if val is not None and list_name:
                allowed = set(centroids) if list_name == "region_country" else set(vocab.get(list_name, []))
                if val not in allowed:
                    errors.append(f"{f}: '{val}' is not a v6 value")
            attrs[f] = val
        if isinstance(attrs[f], str) and f in lengths and len(attrs[f]) > lengths[f]:
            errors.append(f"{f}: longer than {lengths[f]} characters")
    errors += [f"{f}: required" for f in REQUIRED_ON_LOAD if not attrs.get(f)]
    if attrs.get("drp_YN") != "yes":
        attrs["glide_number"] = None
    elif attrs.get("glide_number") and not re.match(r"^[A-Z]{2}-\d{4}-\d{6}-[A-Z]{3}$", attrs["glide_number"]):
        errors.append("glide_number: not in the format XX-YYYY-NNNNNN-ISO")
    if attrs.get("use_case_generic") == "no" and not attrs.get("use_case_broad"):
        errors.append("use_case_broad: required when use_case_generic = no")
    for c in codes(attrs.get("use_case_broad")) if attrs.get("use_case_generic") == "no" else []:
        if c in USE_CASE_FIELDS and not attrs.get(USE_CASE_FIELDS[c]):
            errors.append(f"{USE_CASE_FIELDS[c]}: required when use_case_broad includes {c}")
    if attrs.get("mission_sector_generic") == "no" and not attrs.get("mission_sector_broad_type"):
        errors.append("mission_sector_broad_type: required when mission_sector_generic = no")
    for s in codes(attrs.get("mission_sector_broad_type")) if attrs.get("mission_sector_generic") == "no" else []:
        if s in SECTOR_FIELDS and not attrs.get(SECTOR_FIELDS[s]):
            errors.append(f"{SECTOR_FIELDS[s]}: required when the sectors include {s}")
    if attrs.get("hzrd_rlvnce") == "select_own" and not attrs.get("hzrd_type"):
        errors.append("hzrd_type: required when hzrd_rlvnce = select_own")
    if attrs.get("drm_rlvnce") == "select_own" and not attrs.get("drm_phase"):
        errors.append("drm_phase: required when drm_rlvnce = select_own")
    try:
        x, y = float(r.get("x")), float(r.get("y"))
        if not (-180 <= x <= 180 and -90 <= y <= 90):
            raise ValueError
    except (TypeError, ValueError):
        errors.append("x/y: a WGS84 point is required")
    return attrs, errors


def to_layer_sr(x: float, y: float, wkid: int) -> dict[str, float]:
    if wkid in (102100, 3857):
        lat = max(min(y, 85.0511), -85.0511)
        return {"x": x * 20037508.342789244 / 180, "y": math.log(math.tan((90 + lat) * math.pi / 360)) * 6378137.0}
    return {"x": x, "y": y}


def epoch_ms(iso: str | None) -> int | None:
    if not iso:
        return None
    return int(dt.datetime.strptime(iso, "%Y-%m-%d").replace(tzinfo=dt.timezone.utc).timestamp() * 1000)


def norm_url(url: str | None) -> str:
    s = re.sub(r"^https?://(www\.)?", "", (url or "").strip().lower())
    return re.sub(r"[?#].*$", "", s).rstrip("/")


def load(args: argparse.Namespace) -> int:
    vocab, centroids, lengths = load_choice_codes(), load_centroids(), load_field_lengths()
    rows = read_review(Path(args.review))
    print(f"{len(rows)} row(s) marked load = yes in {args.review}")
    ready: list[tuple[dict[str, Any], dict[str, Any]]] = []
    blocked = 0
    for r in rows:
        attrs, errors = validate_row(r, vocab, centroids, lengths)
        if errors:
            blocked += 1
            print(f"  BLOCKED source objectid {r.get('source_objectid')}: " + "; ".join(errors))
        else:
            ready.append((r, attrs))
    print(f"{len(ready)} row(s) valid, {blocked} blocked.")
    if not args.apply:
        print("Dry run: nothing was read from or written to ArcGIS. Add --apply (with --pro or --profile) to load.")
        return 1 if blocked else 0
    if blocked and not args.skip_invalid:
        print("Fix the blocked rows (or pass --skip-invalid) before loading.")
        return 1

    from arcgis.features import FeatureLayer
    gis = connect(args)
    target = FeatureLayer(args.target_url, gis)
    legacy = FeatureLayer(args.legacy_url, gis)
    props = target.properties
    sr = (props.get("extent") or {}).get("spatialReference") or {}
    wkid = sr.get("latestWkid") or sr.get("wkid") or 4326
    keep_gid = bool(props.get("supportsApplyEditsWithGlobalIds")) and not args.new_globalids

    # Re-runnable: skip rows whose URL (or kept GlobalID) is already in the target layer.
    existing = target.query(where="1=1", out_fields="resource_url,globalid", return_geometry=False)
    seen_urls = {norm_url(f.attributes.get("resource_url")) for f in existing.features}
    seen_gids = {str(f.attributes.get("globalid") or "").strip("{}").lower() for f in existing.features}

    adds: list[tuple[dict[str, Any], dict[str, Any]]] = []
    for r, attrs in ready:
        gid = str(r.get("source_globalid") or "").strip("{}").lower()
        if norm_url(attrs["resource_url"]) in seen_urls or (keep_gid and gid in seen_gids):
            print(f"  skip source objectid {r.get('source_objectid')}: already in the target layer")
            continue
        a = {**attrs, "publication_yr": epoch_ms(attrs["publication_yr"])}
        if keep_gid and gid:
            a["globalid"] = "{" + gid.upper() + "}"
        geom = {**to_layer_sr(float(r["x"]), float(r["y"]), wkid), "spatialReference": {"wkid": wkid}}
        adds.append((r, {"attributes": a, "geometry": geom}))

    added = failed = thumbs = 0
    for i in range(0, len(adds), 50):
        batch = adds[i:i + 50]
        res = target.edit_features(adds=[f for _, f in batch], use_global_ids=keep_gid, rollback_on_failure=False)
        for (r, _), out in zip(batch, res.get("addResults", [])):
            if not out.get("success"):
                failed += 1
                print(f"  FAILED source objectid {r.get('source_objectid')}: {out.get('error')}")
                continue
            added += 1
            try:
                thumbs += copy_thumbnail(legacy, int(r["source_objectid"]), target, out["objectId"])
            except Exception as e:  # report and continue; the record itself is in
                print(f"  thumbnail not copied for source objectid {r.get('source_objectid')}: {e}")
    print(f"Added {added}, failed {failed}, thumbnails copied {thumbs}. Verify counts and attachments read-only.")
    return 0 if not failed else 1


def copy_thumbnail(legacy: Any, legacy_oid: int, target: Any, target_oid: int) -> int:
    """Copy the legacy record's image attachment (keyword 'thumbnail' first) with keyword 'thumbnail'."""
    atts = [a for a in legacy.attachments.get_list(legacy_oid) if str(a.get("contentType", "")).startswith("image/")]
    if not atts:
        return 0
    atts.sort(key=lambda a: 0 if str(a.get("keywords") or "").lower() == "thumbnail" else 1)
    with tempfile.TemporaryDirectory() as tmp:
        paths = legacy.attachments.download(oid=legacy_oid, attachment_id=atts[0]["id"], save_path=tmp)
        path = paths[0] if isinstance(paths, list) else paths
        return 1 if target.attachments.add(target_oid, path, keywords="thumbnail") else 0


# ---------------------------------------------------------------------------------------------------

def connect(args: argparse.Namespace) -> Any:
    from arcgis.gis import GIS
    if args.pro:
        return GIS("pro")
    if args.profile:
        return GIS(profile=args.profile)
    sys.exit("Sign in with --pro (ArcGIS Pro's active portal) or --profile <stored arcgis profile>.")


def review(args: argparse.Namespace) -> int:
    vocab, centroids = load_choice_codes(), load_centroids()
    if args.input:
        records = read_legacy_file(Path(args.input), args.limit)
        source = f"file {Path(args.input).name}"
    else:
        records = read_legacy_layer(connect(args), args.source_url, args.where, args.limit)
        source = f"legacy layer {args.source_url or 'item ' + LEGACY_ITEM} (read-only), where {args.where}"
    print(f"Read {len(records)} legacy record(s) from {source}.")
    rows = build_review(records, None if args.no_ai else args.extract_url, args.workers, vocab, centroids)
    write_review(rows, Path(args.out), source)
    flagged = sum(1 for r in rows if r["flags"])
    print(f"Wrote {args.out} ({len(rows)} rows, {flagged} with flags). Review it, set load = yes, then run 'load'.")
    return 0


def main(argv: Iterable[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    for name in ("review", "load"):
        s = sub.add_parser(name)
        s.add_argument("--pro", action="store_true", help="use ArcGIS Pro's active sign-in")
        s.add_argument("--profile", help="stored arcgis profile name")
    r = sub.choices["review"]
    r.add_argument("--input", help="CSV/XLSX export of the legacy layer instead of reading the layer")
    r.add_argument("--source-url", help=f"legacy layer URL (default: item {LEGACY_ITEM})")
    r.add_argument("--where", default="1=1", help="filter the legacy records (default: all)")
    r.add_argument("--limit", type=int, help="only the first N records (by objectid)")
    r.add_argument("--extract-url", default=EXTRACT_URL, help=f"the app's /api/extract (default {EXTRACT_URL})")
    r.add_argument("--no-ai", action="store_true", help="mapping only; leave the AI columns blank")
    r.add_argument("--workers", type=int, default=2, help="parallel /api/extract calls (default 2)")
    r.add_argument("--out", default="legacy_review.xlsx")
    ld = sub.choices["load"]
    ld.add_argument("--review", required=True, help="the reviewed spreadsheet")
    ld.add_argument("--target-url", default=V6_URL, help="the v6 source layer (not a view)")
    ld.add_argument("--legacy-url", default=LEGACY_URL, help="legacy layer, read for thumbnail attachments")
    ld.add_argument("--apply", action="store_true", help="write; without it the load is an offline dry run")
    ld.add_argument("--skip-invalid", action="store_true", help="with --apply, load the valid rows and skip blocked ones")
    ld.add_argument("--new-globalids", action="store_true", help="don't keep the legacy GlobalIDs")
    args = p.parse_args(list(argv) if argv is not None else None)
    return review(args) if args.cmd == "review" else load(args)


if __name__ == "__main__":
    sys.exit(main())
