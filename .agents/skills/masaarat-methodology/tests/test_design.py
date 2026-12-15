"""Run from the skill directory with python -B -m unittest discover -s tests."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import eligibility as gate


class DesignTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.file = Path(tmp.name) / "comparison.json"
        self.scope = dict(domain="ai", course="sample", version="v2")
        self.spec = dict(titles={lang: "Practice" for lang in gate.R["locales"]},
                         firstTask="Start with the supplied brief", excludes="Publishing",
                         decision="revise", comparison="evidence/comparison.json")
        self.match = dict(domain="ai", course="sample", version="v1",
                          overlap="Read a brief", difference="Change a constraint")
        self.report = dict(self.scope, catalogueSha256="a" * 64, complete=True,
                           findings="Different practical test", matches=[self.match])

    def validate(self):
        self.file.write_text(json.dumps(self.report), encoding="utf-8")
        gate.design(self.spec, self.scope, {"evidence/comparison.json": self.file}.__getitem__)

    def test_previous_version_and_documented_no_matches(self):
        self.validate()
        self.report["matches"] = []
        self.spec["decision"] = "new"
        self.validate()

    def test_supported_changes(self):
        for decision in ("revise", "extend", "merge", "split"):
            self.spec["decision"] = decision
            self.validate()

    def test_no_first_action_or_boundaries(self):
        for key in ("firstTask", "excludes"):
            with self.subTest(key=key):
                original = self.spec[key]
                self.spec[key] = " "
                with self.assertRaises(ValueError):
                    self.validate()
                self.spec[key] = original

    def test_missing_locale(self):
        del self.spec["titles"]["ar-Gulf"]
        with self.assertRaises(ValueError):
            self.validate()

    def test_unknown_decision(self):
        self.spec["decision"] = "skip"
        with self.assertRaises(ValueError):
            self.validate()

    def test_invalid_evidence(self):
        for key, value in (("domain", "kids"), ("course", "another"), ("version", "v1"),
                           ("catalogueSha256", "bad"), ("findings", ""), ("matches", None),
                           ("complete", False), ("complete", 1)):
            with self.subTest(key=key, value=value):
                original = self.report[key]
                self.report[key] = value
                with self.assertRaises(ValueError):
                    self.validate()
                self.report[key] = original

    def test_bad_candidates(self):
        for matches in ([self.match, self.match], [dict(self.match, **self.scope)],
                        [dict(self.match, difference="")], [dict(self.match, overlap="")],
                        [dict(self.match, domain="unknown")]):
            with self.subTest(matches=matches):
                self.report["matches"] = matches
                with self.assertRaises(ValueError):
                    self.validate()
