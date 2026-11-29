"""Compare the anonymous, server-rendered course with its approved edition."""
import json
import os
import re
import time
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlencode, urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

SITE = "https://masaarat.ai"
ENDPOINT = SITE + "/api/public/curriculum-seo"
LOCALES = {"ar-EG", "ar-Gulf", "ar-MSA", "en"}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def request(url, data=None, headers=None):
    headers = {"User-Agent": "Masaarat-Curriculum-SEO/1.0 (+https://masaarat.ai)", **(headers or {})}
    req = Request(url, data=data, headers=headers)
    with build_opener(NoRedirect()).open(req, timeout=15) as response:
        content = response.read(16_000_001)
        if response.status != 200 or len(content) > 16_000_000:
            raise ValueError("Invalid response")
        return content.decode("utf-8"), response.headers


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.text = {"h1": [], "title": [], "script": []}
        self.meta, self.links, self.canonicals = {}, set(), []
        self.capture = None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in ("h1", "title") or (tag == "script" and a.get("type") == "application/ld+json"):
            self.capture = tag
            self.text[tag].append("")
        if tag == "meta":
            self.meta[a.get("name", "")] = a.get("content", "")
        if tag == "a" and a.get("href"):
            self.links.add(a["href"])
        if tag == "link" and a.get("rel") == "canonical":
            self.canonicals.append(a.get("href"))

    def handle_endtag(self, tag):
        if tag == self.capture:
            self.capture = None

    def handle_data(self, value):
        if self.capture:
            self.text[self.capture][-1] += value


def verify(edition, read=request, base=SITE, deadline=None):
    area, course = edition["area"], edition["id"]
    course_path = f"/outlines/{area}/{course}"
    if area == "ai":
        course_path = f"/programs/ai/{course}"
    if area == "academic" and course.startswith("AC-MGT-"):
        course_path = f"/programs/management/{course}"
    prefix = f"/lessons/{area}/{course}/"
    lessons = edition["lessons"]
    pages = {}
    for lang in edition["locales"]:
        pages[course_path + "?locale=" + lang] = (lang, edition["title"][lang], (edition["summary"] or {}).get(lang), True)
        for lesson in lessons:
            pages[prefix + lesson["id"] + "?locale=" + lang] = (lang, lesson["title"][lang], (lesson["objective"] or {}).get(lang), False)

    previous = edition.get("previous") or {}
    retired = set()
    for lang in previous.get("locales", []):
        old_paths = [course_path] + [prefix + lesson for lesson in previous["lessons"]]
        retired.update(p + "?locale=" + lang for p in old_paths if p + "?locale=" + lang not in pages)

    report = {"checked": 0, "failures": 0, "issues": []}

    def record(code, path):
        report["failures"] += 1
        if len(report["issues"]) < 40:
            locale = parse_qs(urlsplit(path).query).get("locale", ["all"])[0]
            safe_path = path if re.fullmatch(r"/[A-Za-z0-9_/%.-]+(?:\?locale=(?:en|ar-EG|ar-MSA|ar-Gulf))?", path) else course_path
            report["issues"].append({"code": code, "locale": locale if locale in LOCALES else "all", "path": safe_path})

    sitemap = f"/outline-{area}-sitemap.xml"
    try:
        xml = ET.fromstring(read(base + sitemap)[0])
        found = set()
        for loc in xml.findall("{*}url/{*}loc"):
            url = urlsplit(loc.text or "")
            if url.path == course_path or url.path.startswith(prefix):
                path = url.path + "?" + url.query
                if loc.text != SITE + path or path in found:
                    record("unexpected", path)
                else:
                    found.add(path)
        for path in sorted(pages.keys() - found):
            record("missing", path)
        for path in sorted(found - pages.keys()):
            record("unexpected", path)
    except (OSError, ValueError, HTTPException, ET.ParseError):
        record("sitemap", sitemap)

    def inspect(path):
        issues = []
        if deadline and time.monotonic() >= deadline:
            return False, [("incomplete", path)]
        if path in retired:
            try:
                read(base + path)
            except HTTPError as error:
                if error.code in (404,410):
                    return True, []
            except (OSError, ValueError, HTTPException):
                return True, [("response", path)]
            return True, [("retired", path)]
        lang, name, copy, course_page = pages[path]
        try:
            html, headers = read(base + path)
            page = Page()
            page.feed(html)
            if page.canonicals != [SITE + path]:
                issues.append(("canonical", path))
            if len(page.text["h1"]) != 1 or name not in page.text["h1"][0] or not any(name in t for t in page.text["title"]):
                issues.append(("title", path))
            desc = page.meta.get("description")
            if not desc or (copy and desc != copy):
                issues.append(("description", path))
            if re.search(r"\b(noindex|none)\b", (page.meta.get("robots", "") + "," + headers.get("X-Robots-Tag", "")).lower()):
                issues.append(("noindex", path))
            schemas = [json.loads(s) for s in page.text["script"]]
            kind = "Course" if course_page else "LearningResource"
            if not any(isinstance(s, dict) and s.get("@type") == kind and s.get("name") == name and s.get("description") == desc for s in schemas):
                issues.append(("schema", path))
            if course_page:
                wanted = {prefix + row["id"] + "?locale=" + lang for row in lessons}
                actual = {item.removeprefix(SITE) for item in page.links if item.startswith((prefix, SITE + prefix))}
                issues.extend(("link", p) for p in sorted(wanted ^ actual))
        except (OSError, ValueError, HTTPException):
            issues.append(("response", path))
        return True, issues

    with ThreadPoolExecutor(max_workers=4) as pool:
        for checked, issues in pool.map(inspect, [*pages, *sorted(retired)]):
            report["checked"] += int(checked)
            for code, path in issues:
                record(code, path)
    return report


def command(payload):
    token_url = urlsplit(os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"])
    query = parse_qs(token_url.query)
    query["audience"] = [ENDPOINT]
    url = urlunsplit(token_url._replace(query=urlencode(query, doseq=True)))
    token = json.loads(request(url, headers={"Authorization": "Bearer " + os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]})[0])["value"]
    result, _ = request(ENDPOINT, json.dumps(payload).encode(), {"Authorization": "Bearer " + token, "Content-Type": "application/json"})
    return json.loads(result)


if __name__ == "__main__":
    deadline = time.monotonic() + 38 * 60
    while time.monotonic() + 60 < deadline:
        edition = command({"action": "claim"})
        if not edition:
            break
        report = verify(edition, deadline=deadline)
        current = command({"action": "finish", "lease": edition["lease"], "report": report})
        print(edition["area"], edition["id"], report["checked"], "pages,", report["failures"], "issues" if current else "issues (edition superseded)")
