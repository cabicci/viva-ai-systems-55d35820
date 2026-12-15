"""Offline evidence validation. Trust the coordinator's external pins, never a submission's own pin."""
import argparse
import datetime
import hashlib
import json
import re
import sys
import unicodedata
from pathlib import Path

import check as c

R = c.RULES
PHASES = R["course"]["gateOrder"]
SCOPE = R["course"]["comparisonCard"]["scope"]
check = c.expect


def normal(s):
    c.text(s, "identifier")
    check(not any(unicodedata.category(ch).startswith("C") for ch in s), "hidden control")
    return " ".join(unicodedata.normalize("NFKC", s).casefold().split())


def day(value):
    check(isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value), "date format")
    return datetime.date.fromisoformat(value)


def physical(file):
    stat = file.stat()
    return stat.st_dev, stat.st_ino


def identifier(value):
    check(normal(value) == value and re.fullmatch(r"[a-z0-9][a-z0-9._-]*", value), "invalid ID")
    return value


def exact_id(value):
    # Imported IDs are opaque. Never case-fold a learner's existing record.
    c.text(value, "source identifier")
    check(value == value.strip() and not any(unicodedata.category(ch).startswith("C")
                                              for ch in value), "invalid source ID")
    return value


def array(value, label, empty=False):
    check(isinstance(value, list) and (empty or value), label)
    return value


def ids(value, label, empty=False, parse=identifier):
    result = [parse(x) for x in array(value, label, empty)]
    check(len(set(result)) == len(result), label + " duplicated")
    return set(result)


def proof(root, path, digest=None):
    c.text(path, "file name")
    check(re.fullmatch(r"[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*", path), "relative file required")
    check(all(not part.endswith(".") for part in path.split("/")), "noncanonical path")
    file = (root / path).resolve(strict=True)
    check(file.relative_to(root).as_posix() == path, "file alias")
    check(file.is_relative_to(root) and file.is_file() and ".." not in path.split("/"), "file scope")
    raw = file.read_bytes()
    check(raw.strip(), "empty evidence " + path)
    if digest is not None:
        c.fingerprint(digest, "digest")
        check(hashlib.sha256(raw).hexdigest() == digest, "changed " + path)
    return file


def scoped(data, scope):
    check(all(data[n] == scope[n] for n in SCOPE), "wrong course or version")


def assignment(data, available):
    c.fields(data, ["output", "constraint", "success", "uses"], "assessment")
    c.strings(data, ["output", "constraint", "success"], "assessment")
    use = ids(data["uses"], "assessed outcomes", parse=exact_id)
    check(use <= available, "unknown assessment outcome")
    return use


def design(spec, scope, evidence):
    c.fields(spec, ["titles", "firstTask", "excludes", "decision", "comparison"], "design")
    c.fields(spec["titles"], R["locales"], "course titles")
    c.strings(spec["titles"], R["locales"], "course titles")
    c.strings(spec, ["firstTask", "excludes", "comparison"], "design")
    check(spec["decision"] in R["course"]["designDecisions"], "design decision")

    # The reviewer signs this artifact with the map. Completeness and educational
    # value still require comparing the findings with the independent catalogue.
    report = c.read(evidence(spec["comparison"]))
    c.fields(report, SCOPE + ["catalogueSha256", "complete", "findings", "matches"], "comparison")
    scoped(report, scope)
    c.fingerprint(report["catalogueSha256"], "catalogue digest")
    check(report["complete"] is True, "incomplete comparison")
    c.text(report["findings"], "comparison findings")
    seen = set()
    for match in array(report["matches"], "comparison candidates", empty=True):
        c.fields(match, SCOPE + ["overlap", "difference"], "candidate")
        c.strings(match, ["overlap", "difference"], "candidate")
        check(match["domain"] in R["course"]["domains"], "candidate domain")
        key = (match["domain"], exact_id(match["course"]), exact_id(match["version"]))
        check(key != tuple(scope[field] for field in SCOPE), "self comparison")
        check(key not in seen, "duplicate candidate")
        seen.add(key)


def course(plan, inventory, scope, evidence, decision_date):
    c.fields(inventory, SCOPE + ["ids"], "inventory")
    scoped(inventory, scope)
    old = ids(inventory["ids"], "inventory IDs", empty=True, parse=exact_id)
    fields = ["author", "audience", "entry", "promise", "rationale", "transition"]
    c.fields(plan, SCOPE + fields + ["revision", "design", "project", "sources", "stations", "coverage"], "map")
    scoped(plan, scope)
    check(plan["revision"] == R["revision"], "outdated map")
    c.strings(plan, fields, "map")
    design(plan["design"], scope, evidence)
    sources = set()
    for src in array(plan["sources"], "sources"):
        c.fields(src, ["id", "reference", "checked", "scope", "evidence"], "source")
        c.strings(src, ["reference", "checked", "scope"], "source")
        check(day(src["checked"]) <= decision_date, "source checked after authorization")
        check(identifier(src["id"]) not in sources, "duplicate source")
        sources.add(src["id"])
        evidence(src["evidence"])
    stations, steps, consumed, skills = set(), {}, set(), {}
    previous_station = set()
    for station in array(plan["stations"], "stations"):
        c.fields(station, ["id", "title", "outcome", "steps", "challenge"], "station")
        c.strings(station, ["title", "outcome"], "station")
        sid = identifier(station["id"])
        check(sid not in stations, "duplicate station")
        stations.add(sid)
        numbers, local, inputs = set(), set(), set()
        for step in array(station["steps"], "steps"):
            detail = ["title", "skill", "teach", "output", "success", "error", "alternative", "recall"]
            detail += ["input", "location", "activity", "assessment"]
            c.fields(step, detail + ["applies", "id", "number", "requires", "sources"], "step")
            c.strings(step, detail, "step")
            key = exact_id(step["id"])
            if key not in old:
                identifier(key)
            number = step["number"]
            identity = dict(scope, station=sid, step=key, number=number)
            c.validate_identity(identity, key)
            check(key not in steps and number not in numbers, "duplicate step or station number")
            prereqs = ids(step["requires"], "requires", empty=True, parse=exact_id)
            check(prereqs <= steps.keys(), "unknown, later or circular prerequisite " + key)
            check(ids(step["sources"], "step sources") <= sources, "missing source")
            applies = ids(step["applies"], "applied outcomes", empty=True, parse=exact_id)
            check(applies <= prereqs, "activity uses undeclared prerequisite")
            inputs.update(applies)
            consumed.update(applies)
            local.add(key)
            numbers.add(number)
            skills[key] = normal(step["skill"])
            steps[key] = identity
        use = assignment(station["challenge"], steps.keys())
        check(use & local and len({skills[u] for u in use}) >= 2, "challenge lacks combined skills")
        check(not previous_station or inputs & previous_station, "missing station transition")
        previous_station = local
        consumed.update(use)
    check(consumed == steps.keys(), "unused step outcome")
    check(assignment(plan["project"], stations) == stations, "project coverage")
    mapped, targets, added = set(), set(), set()
    for row in array(plan["coverage"], "coverage"):
        c.fields(row, ["old", "new", "reason"], "mapping")
        c.text(row["reason"], "decision reason")
        dest = ids(row["new"], "targets", empty=True, parse=exact_id)
        check(dest <= steps.keys(), "unknown target")
        if row["old"] is None:
            check(len(dest) == 1 and not dest & targets, "conflicting addition")
            added.update(dest)
        else:
            original = exact_id(row["old"])
            check(original in old and original not in mapped and not added & dest, "invalid origin")
            mapped.add(original)
            if original in steps:
                check(original in dest, "retired ID reused")
        targets.update(dest)
    check(mapped == old and targets == steps.keys(), "incomplete mapping")
    return steps


def verify_assets(guide, kit, assistant):
    check(c.sha(guide) == R["guideSha256"], "guide")
    for folder, key in [(kit, "manifestSha256"), (assistant, "assistantManifestSha256")]:
        root = folder.resolve(strict=True)
        manifest = c.read(proof(root, "manifest.json", R["ci"][key]))
        for name, digest in manifest["files"].items():
            proof(root, name, digest)
    check(manifest["baseManifestSha256"] == R["ci"]["manifestSha256"], "wrong base kit")


def run(args):
    root = args.bundle.resolve(strict=True)
    scope = dict(domain=identifier(args.domain), course=exact_id(args.course),
                 version=identifier(args.version))
    check(scope["domain"] in R["course"]["domains"], "unknown domain")
    verify_assets(args.guide, args.kit, args.assistant_kit)
    for pin in [args.pin, args.inventory_pin]:
        c.fingerprint(pin, "external pin")
    inventory = c.read(proof(root, "inventory.json", args.inventory_pin))
    step_id = exact_id(args.step)
    pin, reviews = args.pin, {}
    phases = PHASES[:PHASES.index(args.phase) + 1]
    for phase in reversed(phases):
        item = c.read(proof(root, "review-" + phase + ".json", pin))
        c.fields(item, ["phase", "reference", "step", "reviewer", "verdict", "previous",
                        "files", "evidence", "at"], "independent decision")
        check(item["phase"] == phase and item["step"] == step_id and item["verdict"] == "approved",
              "wrong decision, step or phase")
        check(item["reference"] == c.reference_fingerprint(), "stale methodology")
        check(isinstance(item["files"], dict), "files")
        when = day(item["at"])
        check(when <= datetime.date.today(), "future decision")
        if reviews:
            check(when <= later, "decision order")
        later = when
        reviews[phase] = item
        pin = item["previous"]
        if phase != "author":
            c.fingerprint(pin, "prior decision")
    check(pin is None, "unexpected prior decision")
    used_evidence = {}
    source_files = {}
    watched = {}
    for phase in phases:
        item = reviews[phase]
        reviewer = normal(item["reviewer"])
        files = item["files"]

        verified = {}
        for name, digest in files.items():
            c.fingerprint(digest, name)
            verified[name] = proof(root, name, digest)

        def bound(name):
            check(name in files, "unbound file " + str(name))
            return verified[name]

        def evidence(name, role=None):
            check(isinstance(name, str) and name.startswith("evidence/"), "evidence path")
            file = bound(name)
            key = physical(file)
            if key in used_evidence:
                check(role and used_evidence[key] == role, "duplicate evidence reference")
            used_evidence[key] = role
            return file

        evidence(item["evidence"])
        if phase == "author":
            check(files.get("inventory.json") == args.inventory_pin, "inventory mismatch")
            plan = c.read(bound("map.json"))
            check(reviewer != normal(plan["author"]), "self-approved map")
            steps = course(plan, inventory, scope, evidence, day(item["at"]))
            check(step_id in steps, "unmapped step")
            continue
        if phase in ("playback", "accept"):
            for locale in R["locales"]:
                path = "watched.json" if phase == "playback" else "linked.json"
                media = c.read(evidence("evidence/" + locale + "/" + path))
                digests = ["videoSha256", "audioSha256", "captionsSha256"]
                c.fields(media, ["identity", "locale", "edition", "videoId", *digests], "media")
                c.validate_identity(media["identity"], "media")
                check(media["identity"] == steps[step_id] and media["locale"] == locale,
                      "wrong media scope")
                c.strings(media, ["edition", "videoId"], "media")
                for field in digests:
                    c.fingerprint(media[field], "media " + field)
                if phase == "playback":
                    watched[locale] = media
                else:
                    check(watched[locale] == media, "linked media differs from reviewed media")
        if phase == "playback":
            check(reviewer not in authors, "self-approved playback")
            for lang in R["locales"]:
                evidence("evidence/" + lang + "/playback.md")
            continue
        handoff = c.read(bound(phase + ".json"))
        c.validate(handoff)
        check(handoff["identity"] == steps[step_id], "wrong step identity")
        authors = {normal(v["author"]) for v in handoff["versions"].values()}
        check(reviewer not in authors, "self-approved content")
        shared, private = set(), set()
        for lang, version in handoff["versions"].items():
            source = bound("content/" + lang + ".json")
            check(files["content/" + lang + ".json"] == version["sourceSha256"], "wrong content hash")
            body = c.read(source)
            check(body["identity"] == handoff["identity"] and body["locale"] == lang, "wrong material")
            c.validate_identity(body["identity"], "material")
            c.fields(body["elements"], c.ELEMENTS, "content elements")
            check(len(set(version["elements"].values())) == len(c.ELEMENTS), "duplicate element reference")
            for key, value in body["elements"].items():
                check(value["id"] == version["elements"][key], "element ID")
                c.text(value["text"], "learning content")
            for lane in ["assistantSources", "taskSources"]:
                for src in version[lane]:
                    name = src["id"]
                    check(name.startswith("sources/" + lang + "/" + lane + "/"), "source lane")
                    location = physical(bound(name))
                    role = (lang, lane, src["kind"], name)
                    check(source_files.setdefault(location, role) == role, "source alias")
                    if lane == "assistantSources":
                        shared.add(files[name])
                    elif src["kind"] in ("rubric", "reference"):
                        private.add(files[name])
                    check(files[name] == src["sha256"], "source mismatch")
            check(not shared & private, "private task source copied into explanation")
            for name in (["activities", "dialogue", "explanation"] if phase == "media" else ["journey", "isolation"]):
                evidence("evidence/" + lang + "/" + name + ".md")
            for key, result in version["review"].items():
                verdict = result["status"]
                check(normal(result["reviewer"]) not in authors, "author among reviewers")
                path = result["evidence"]
                check(path.startswith("evidence/" + lang + "/"), "review locale")
                if phase == "media" and key not in R["course"]["initialQuality"] and verdict == "لم يُختبر":
                    if path in files:
                        evidence(path, (lang, key))
                    continue
                check(verdict in ("اجتاز", "غير منطبق"), "unresolved review " + key)
                file = evidence(path, (lang, key))
                if verdict == "غير منطبق":
                    check(key not in R["course"]["initialQuality"] and key != "الوسائط",
                          "essential review missing")
                    c.strings(c.read(file), ["reason", "alternative"], "exception")
        content = {lang: {key: val for key, val in data.items() if key != "review"}
                   for lang, data in handoff["versions"].items()}
        if phase == "media":
            approved_content = content
        else:
            check(content == approved_content, "changed content requires fresh review")
    return {"phase": args.phase, "step": step_id, "stepsReviewedInMap": len(steps),
            "evidenceValid": True, "releaseAuthorized": False, "spendingAuthorized": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ["bundle", "guide", "kit", "assistant-kit"]:
        parser.add_argument("--" + name, required=True, type=Path)
    for name in ["pin", "inventory-pin", "step", *SCOPE]:
        parser.add_argument("--" + name, required=True)
    parser.add_argument("--phase", choices=PHASES, required=True)
    try:
        result = run(parser.parse_args())
    except (ValueError, KeyError, OSError, TypeError, RuntimeError) as exc:
        print(json.dumps({"evidenceValid": False, "releaseAuthorized": False, "error": str(exc)}))
        sys.exit(1)
    print(json.dumps(result))


if __name__ == "__main__":
    main()
