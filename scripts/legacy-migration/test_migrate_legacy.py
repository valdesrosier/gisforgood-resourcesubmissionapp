"""Offline tests for migrate_legacy.py (no ArcGIS or network). Run with:
    python -m unittest discover -s scripts/legacy-migration -p "test_*.py"
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import migrate_legacy as ml  # noqa: E402

VOCAB = ml.load_choice_codes()
CENTROIDS = ml.load_centroids()
LENGTHS = ml.load_field_lengths()


def legacy(**attrs):
    base = {
        "objectid": 1, "resource_type": "solution", "resource_name": "Example", "resource_url": "https://example.org/",
        "short_desc_2000": "An example.", "organization": "Org", "publication_yr": 1704067200000,
        "public_YN": "yes", "status": "active", "region_country": "Kenya", "capabilities": "mapping",
        "info_mgmnt_phase": "data_collection", "mission_sector_rlvnce": "select_own",
        "mission_sector_broad_type": "humanitarian", "mission_sector_humanitarian": "shelter",
        "hzrd_rlvnce": "none", "drm_rlvnce": "none", "dev_prgrm_rlvnce": "none",
    }
    base.update(attrs)
    return base


class MappingTests(unittest.TestCase):
    def map(self, **attrs):
        return ml.map_record(legacy(**attrs), VOCAB, CENTROIDS)

    def test_analytics_ai_splits_and_is_compared(self):
        m = self.map(capabilities="mapping,analytics_ai")
        self.assertEqual(m.values["capabilities"], ["mapping", "analytics", "ai"])
        self.assertIn("capabilities", m.compare)

    def test_collaboration_engagement_dropped(self):
        m = self.map(info_mgmnt_phase="data_collection,collaboration_engagement")
        self.assertEqual(m.values["info_mgmnt_phase"], ["data_collection"])

    def test_environment_codes(self):
        m = self.map(mission_sector_broad_type="environment",
                     mission_sector_environment="conservation,agriculture_fishing_forestry",
                     mission_sector_humanitarian=None)
        v = m.values
        self.assertEqual(v["mission_sector_broad_type"], ["conservation_environment", "int_dev"])
        self.assertEqual(v["mission_sector_environment"], ["biodiversity_species"])
        self.assertEqual(v["mission_sector_int_dev"], ["agriculture_rural"])
        self.assertIn("mission_sector_environment", m.compare)

    def test_mission_all_is_generic_with_blank_values(self):
        m = self.map(mission_sector_rlvnce="all", mission_sector_broad_type="health,humanitarian")
        self.assertEqual(m.values["mission_sector_generic"], "yes")
        self.assertEqual(m.values["mission_sector_broad_type"], [])

    def test_mission_none_goes_to_ai(self):
        m = self.map(mission_sector_rlvnce="none", mission_sector_broad_type=None, mission_sector_humanitarian=None)
        self.assertIn("mission_sector_generic", m.ai_fill)
        self.assertIsNone(m.values["mission_sector_generic"])

    def test_health_catch_all_needs_ai_subset(self):
        m = self.map(mission_sector_broad_type="health", mission_sector_health="health", mission_sector_humanitarian=None)
        self.assertEqual(m.values["mission_sector_health"], [])
        self.assertIn("mission_sector_health", m.ai_fill)

    def test_hum_input_unions(self):
        m = self.map(mission_sector_hum_input="wash")
        self.assertEqual(m.values["mission_sector_humanitarian"], ["shelter", "wash"])

    def test_drm_phase_from_risk_type(self):
        m = self.map(drm_rlvnce="select_own", drm_broad_type="risk_mitigation,response",
                     risk_type="assess_hazards,risk_education")
        self.assertEqual(m.values["drm_phase"], ["understand_risk", "mitigate_risk", "response"])
        m = self.map(drm_rlvnce="select_own", drm_broad_type="risk_mitigation")
        self.assertEqual(m.values["drm_phase"], ["understand_risk"])

    def test_blank_gates_become_none_and_are_compared(self):
        m = self.map(hzrd_rlvnce=None, drm_rlvnce=None)
        self.assertEqual((m.values["hzrd_rlvnce"], m.values["drm_rlvnce"]), ("none", "none"))
        self.assertIn("hzrd_rlvnce", m.compare)

    def test_use_cases_derived_from_drm_and_dev_cycle(self):
        m = self.map(drm_rlvnce="select_own", drm_broad_type="response", response_type="assess_damage",
                     dev_prgrm_rlvnce="select_own", dev_prgrm_cycle="understand_situation")
        v = m.values
        self.assertEqual(v["use_case_generic"], "no")
        self.assertEqual(v["use_case_broad"], ["describe", "assess"])
        self.assertEqual(v["use_case_assess"], ["assess_damage"])
        self.assertEqual(v["use_case_describe"], ["map_area_profile"])

    def test_dev_all_proposes_generic(self):
        m = self.map(dev_prgrm_rlvnce="all", dev_prgrm_cycle="understand_situation,define_gaps")
        self.assertEqual(m.values["use_case_generic"], "yes")
        self.assertEqual(m.values["use_case_broad"], [])

    def test_nothing_derived_goes_to_ai(self):
        m = self.map()
        self.assertIn("use_case_generic", m.ai_fill)

    def test_region_rename_and_unknown(self):
        m = self.map(region_country="Relevant to several countries in North America")
        self.assertEqual(m.values["region_country"], "Relevant to several countries in Northern America")
        m = self.map(region_country="Atlantis")
        self.assertIsNone(m.values["region_country"])
        self.assertIn("region_country", m.ai_fill)

    def test_unknown_codes_dropped(self):
        m = self.map(data_type="not_a_code")
        self.assertEqual(m.values["data_type"], [])
        self.assertTrue(any("not_a_code" in f for f in m.flags))


class FinalizeAndLocationTests(unittest.TestCase):
    def test_ai_fills_only_ai_fields_and_flags_differences(self):
        m = ml.map_record(legacy(capabilities="analytics_ai"), VOCAB, CENTROIDS)
        draft = {"resource_format": ["web_app"], "keywords": "maps", "capabilities": ["analytics"],
                 "resource_name": "Something else", "use_case_generic": "yes"}
        final = ml.finalize(m, draft, VOCAB, CENTROIDS)
        self.assertEqual(final["resource_format"], ["web_app"])
        self.assertEqual(final["resource_name"], "Example")
        self.assertEqual(final["capabilities"], ["analytics", "ai"])
        self.assertTrue(any(f.startswith("capabilities: AI suggests analytics") for f in m.flags))
        self.assertEqual(final["use_case_broad"], [])

    def test_no_draft_flags_manual_fill(self):
        m = ml.map_record(legacy(), VOCAB, CENTROIDS)
        ml.finalize(m, None, VOCAB, CENTROIDS)
        self.assertTrue(any(f.startswith("AI pass not run") for f in m.flags))

    def test_location(self):
        m = ml.Mapping()
        self.assertEqual(ml.location({"region_country": "Kenya"}, (37.0, 0.5), CENTROIDS, m)[2], "legacy point")
        region = "Relevant to several countries in Africa"
        x, y, src = ml.location({"region_country": region}, (0.0, 0.0), CENTROIDS, m)
        self.assertEqual((x, y, src), (*CENTROIDS[region], "region/country centroid"))
        self.assertEqual(ml.location({"region_country": "Kenya"}, (0.0, 0.0), CENTROIDS, m)[:2], CENTROIDS["Kenya"])

    def test_iso_date(self):
        self.assertEqual(ml.iso_date(1704067200000), "2024-01-01")
        self.assertEqual(ml.iso_date("3/7/2021 10:00:00 AM"), "2021-03-07")
        self.assertEqual(ml.iso_date("2019"), "2019-01-01")
        self.assertIsNone(ml.iso_date(""))


class ValidateRowTests(unittest.TestCase):
    def row(self, **over):
        r = {"resource_type": "solution", "resource_name": "Example", "resource_url": "https://example.org/",
             "drp_YN": "no", "short_desc_2000": "Text", "resource_format": "web_app", "region_country": "Kenya",
             "organization": "Org", "publication_yr": "2024-01-01", "public_YN": "yes", "status": "active",
             "use_case_generic": "yes", "mission_sector_generic": "no", "mission_sector_broad_type": "humanitarian",
             "mission_sector_humanitarian": "shelter", "hzrd_rlvnce": "none", "drm_rlvnce": "none",
             "info_mgmnt_phase": "data_collection", "capabilities": "mapping", "x": 37.9, "y": 0.02}
        r.update(over)
        return r

    def test_valid_row(self):
        attrs, errors = ml.validate_row(self.row(), VOCAB, CENTROIDS, LENGTHS)
        self.assertEqual(errors, [])
        self.assertEqual(attrs["publication_yr"], "2024-01-01")
        self.assertIsNone(attrs["glide_number"])

    def test_errors(self):
        _, errors = ml.validate_row(self.row(
            capabilities="mapping,bogus", region_country="Atlantis", mission_sector_humanitarian=None,
            hzrd_rlvnce="select_own", drp_YN="yes", glide_number="EQ-23-1-TR", x=None, organization=""),
            VOCAB, CENTROIDS, LENGTHS)
        text = " | ".join(errors)
        for expected in ("unknown codes bogus", "region_country", "mission_sector_humanitarian: required",
                         "hzrd_type: required", "glide_number", "x/y", "organization: required"):
            self.assertIn(expected, text)

    def test_use_case_cluster_needs_subset(self):
        _, errors = ml.validate_row(self.row(use_case_generic="no", use_case_broad="assess"), VOCAB, CENTROIDS, LENGTHS)
        self.assertIn("use_case_assess: required when use_case_broad includes assess", errors)


if __name__ == "__main__":
    unittest.main()
