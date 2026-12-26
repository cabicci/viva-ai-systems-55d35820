---
name: Auto-trigger lesson video on content change
description: Legacy lesson video builds remain frozen. Editing a lesson never authorizes a rebuild.
type: preference
---

# ⛔ FROZEN — Content-freeze mode

**Status: Frozen since 2026-06-03**
كل توليد فيديو على Bunny و rendering عبر Remotion **متوقف**. السبب: المحتوى محتاج إعادة هيكلة كاملة (إعادة ترتيب المسارات + إعادة كتابة Builder m5+/Automator m3-4). أي rebuild دلوقتي = إهدار credits + فيديوهات هتتعمل تاني بعد أسابيع.

## القواعد خلال الـ freeze
- ❌ ممنوع تشغيل `bash scripts/trigger-lesson.sh` لأي سبب.
- ❌ ممنوع rebuild للـ 9 orphan videos.
- ❌ ممنوع `bunx remotion render` لأي درس.
- ✅ تعديلات على `src/components/intro/lessons/*.ts` مسموحة وبتُسجَّل في roadmap بدون trigger.
- ✅ rename للملفات/الـ GUIDs مسموح بس بدون re-render.

## شرط رفع الـ freeze
يستمر وقف التوليد التلقائي حتى اكتمال المحتوى وترتيب المسارات وموافقة المالك صراحةً على الاستئناف. تغيير أدوات الاختبار لا يرفع التجميد.

---

# Auto-trigger lesson video build (مرجع تاريخي — معطّل دلوقتي)

**Rule (user-stated):** أي تغيير في محتوى درس = AI يبعت تلقائي لـ GitHub Action علشان يعيد توليد الفيديو بالمحتوى الجديد. مفيش انتظار لأمر يدوي.

## How (لما الـ freeze يترفع)

After editing ANY file under `src/components/intro/lessons/*.ts`, run:

```bash
bash scripts/trigger-lesson.sh "<lesson-id-1>,<lesson-id-2>,..." --force-script
```

- Lesson ID = filename without `.ts`.
- Batch all edited lessons in one comma-separated call (≤400 chars total).
- Always pass `--force-script` (cache bypass).
- The script needs `GH_PAT` env var.
