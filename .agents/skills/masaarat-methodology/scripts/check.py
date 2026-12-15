"""Offline structure checks for authoring handoffs. No network or student data."""
import argparse
import hashlib
import json
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read(path):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError("duplicate key")
            result[key] = value
        return result
    return json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique)


RULES = read(ROOT / "references/rules.json")
ELEMENTS = [e for stage in RULES["stages"] for e in stage["elements"]]
IDENTITY = ["domain", "course", "station", "step", "version"]


def expect(ok, where):
    if not ok:
        raise ValueError(where)


def fields(value, names, where):
    expect(isinstance(value, dict) and set(value) == set(names), where)


def text(value, where):
    expect(isinstance(value, str) and any(unicodedata.category(ch)[0] in "LNPS" for ch in value), where)


def strings(obj, keys, where):
    for key in keys:
        text(obj.get(key), where + "." + key)


def fingerprint(value, where):
    expect(isinstance(value, str) and re.fullmatch("[a-f0-9]{64}", value), where)


def validate_identity(identity, where):
    fields(identity, IDENTITY + ["number"], where)
    strings(identity, IDENTITY, where)
    number = identity["number"]
    # JSON true and 1.0 compare equal to 1 in Python. Check the type before matching.
    expect(type(number) is int and number > 0, where + ".number")


def validate(data):
    fields(data, ["revision", "identity", "student", "versions"], "handoff")
    expect(data["revision"] == RULES["revision"], "revision")
    expect(json.dumps(data["student"], sort_keys=True) ==
           json.dumps(RULES["student"], sort_keys=True), "student policy")
    identity = data["identity"]
    validate_identity(identity, "identity")
    fields(data["versions"], RULES["locales"], "locales")
    for locale, version in data["versions"].items():
        fields(version, ["author", "audience", "sourceSha256", "elements",
                         "assistantSources", "taskSources", "review"], locale)
        strings(version, ["author", "audience"], locale)
        fingerprint(version["sourceSha256"], locale + ".source")
        fields(version["elements"], ELEMENTS, locale + ".elements")
        strings(version["elements"], ELEMENTS, locale + ".elements")
        fields(version["review"], RULES["quality"], locale + ".quality")
        for criterion, verdict in version["review"].items():
            fields(verdict, ["status", "evidence", "reviewer"], criterion)
            expect(verdict["status"] in RULES["verdicts"], criterion)
            strings(verdict, ["evidence", "reviewer"], criterion)
            expect(verdict["reviewer"].strip().casefold() !=
                   version["author"].strip().casefold(), "self-review")
        used = set()
        for lane, kinds in (("assistantSources", {"lesson", "transcript"}),
                            ("taskSources", {"task", "constraints", "rubric", "reference"})):
            items = version[lane]
            expect(isinstance(items, list) and items, lane)
            found = set()
            for index, item in enumerate(items):
                fields(item, ["kind", "id", "locale", "identity", "sha256"] +
                       (["taskId"] if lane == "taskSources" else []), lane)
                text(item["id"], lane)
                fingerprint(item["sha256"], lane)
                validate_identity(item["identity"], f"{locale}.{lane}[{index}].identity")
                expect(item["locale"] == locale and item["identity"] == identity, lane + ".scope")
                expect(item["kind"] in kinds and item["id"].strip() not in used, lane + ".kind/id")
                if lane == "taskSources":
                    expect(item["taskId"] == version["elements"]["task"], lane + ".taskId")
                used.add(item["id"].strip())
                found.add(item["kind"])
            expect(found == kinds, lane + ".missing source")


def reference_fingerprint():
    parts = ["SKILL.md", "agents/openai.yaml", "references/rules.json",
             "references/method.ar.md", "references/handoff.ar.md",
             "references/course-map.ar.md", "scripts/check.py", "scripts/eligibility.py"]
    key = hashlib.sha256()
    for part in parts:
        key.update(part.encode() + b"\0")
        key.update((ROOT / part).read_bytes().replace(b"\r\n", b"\n") + b"\0")
    return key.hexdigest()


def main():
    args = argparse.ArgumentParser()
    args.add_argument("--role", required=True, choices=["author", "reviewer", "platform"])
    args.add_argument("--kit", type=Path)
    args.add_argument("--guide", type=Path)
    args.add_argument("--handoff", type=Path)
    opts = args.parse_args()
    if opts.guide:
        expect(sha(opts.guide) == RULES["guideSha256"], "guide digest")
    if opts.kit:
        path = opts.kit / "manifest.json"
        expect(sha(path) == RULES["ci"]["manifestSha256"], "CI manifest")
        kit = read(path)
        for name, expected in kit["files"].items():
            asset = (opts.kit / name).resolve()
            expect(asset.is_relative_to(opts.kit.resolve()) and sha(asset) == expected, "CI " + name)
    if opts.handoff:
        validate(read(opts.handoff))
    print(json.dumps({"role": opts.role, "revision": RULES["revision"],
                      "fingerprint": reference_fingerprint(), "structureOnly": True,
                      "eligibilityChecked": False, "guideChecked": bool(opts.guide),
                      "kitChecked": bool(opts.kit), "structureChecked": bool(opts.handoff),
                      "releaseAuthorized": False}))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, TypeError, KeyError) as error:
        print("Check blocked:", error, file=sys.stderr)
        sys.exit(1)
