from urllib.error import HTTPError
from html import escape
import json
import unittest
from verify_curriculum_seo import SITE, verify


class PublicEditionTest(unittest.TestCase):
    def setUp(self):
        self.edition = {
            "area": "academic", "id": "AC-MGT-Demo", "locales": ["en", "ar-EG"],
            "title": {"en": "Design & planning", "ar-EG": "التصميم والتخطيط"}, "summary": None,
            "lessons": [{"id": "first", "title": {"en": "First", "ar-EG": "الدرس الأول"},
                         "objective": {"ar-EG": "تحديد احتياجات المشروع"}}],
        }
        self.course = "/programs/management/AC-MGT-Demo"
        self.lesson = "/lessons/academic/AC-MGT-Demo/first"
        self.pages = {}
        for locale in self.edition["locales"]:
            for path, entry, kind in [(self.course, self.edition, "Course"),
                                      (self.lesson, self.edition["lessons"][0], "LearningResource")]:
                name = entry["title"][locale]
                route = path + "?locale=" + locale
                desc = (entry.get("objective") or {}).get(locale, "Catalogue description")
                schema = json.dumps({"@type": kind, "name": name, "description": desc})
                self.pages[route] = (
                    f'<title>{escape(name)} | Masaarat</title><meta name="description" content="{desc}">'
                    f'<link rel="canonical" href="{SITE}{route}"><h1><span>{escape(name)}</span></h1>'
                    f'<script type="application/ld+json">{schema}</script>'
                    f'<a href="{self.lesson}?locale={locale}">Lesson</a>')
        self.sitemap = "/outline-academic-sitemap.xml"
        rows = "".join(f"<url><loc>{SITE}{p}</loc></url>" for p in self.pages)
        self.pages[self.sitemap] = f"<urlset>{rows}</urlset>"

    def check(self):
        return verify(self.edition, read=lambda url: (self.pages[url.removeprefix(SITE)], {}))

    def test_published_languages_and_optional_copy(self):
        self.assertEqual(self.check(), {"checked": 4, "failures": 0, "issues": []})

    def test_withdrawn_urls_must_return_404_or_410(self):
        old = "/lessons/academic/AC-MGT-Demo/removed?locale=en"
        self.edition["previous"] = {"locales":["en"], "lessons":["removed","first"]}
        self.pages[old] = "Stale page"
        self.assertEqual(self.check()["issues"], [{"code":"retired","locale":"en","path":old}])
        def after_withdrawal(url):
            if url == SITE + old:
                raise HTTPError(url, 404, "Missing", {}, None)
            return self.pages[url.removeprefix(SITE)], {}
        self.assertEqual(verify(self.edition,read=after_withdrawal), {"checked":5,"failures":0,"issues":[]})

    def test_stale_lesson_and_incorrect_language_copy_are_reported(self):
        ar = self.lesson + "?locale=ar-EG"
        stale = self.lesson.replace("first", "old") + "?locale=ar-EG"
        self.pages[self.sitemap] = self.pages[self.sitemap].replace(ar, stale)
        self.pages[ar] = self.pages[ar].replace("تحديد احتياجات المشروع", "Different copy")
        self.pages[self.course + "?locale=ar-EG"] = self.pages[self.course + "?locale=ar-EG"].replace(ar, stale)
        issues = self.check()["issues"]
        self.assertEqual({(x["code"], x["path"]) for x in issues},
                         {("missing", ar), ("unexpected", stale), ("description", ar), ("schema", ar),
                          ("link", ar), ("link", stale)})
        self.assertTrue(all(x["locale"] == "ar-EG" for x in issues))


if __name__ == "__main__":
    unittest.main()
