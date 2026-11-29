import { seoIssueLabels, type SeoStatus } from "@/lib/seo/verification";

const labels = {
  pending: ["في انتظار الفحص", "Waiting for check"],
  checking: ["الفحص جارٍ", "Checking pages"],
  passed: ["اجتاز الفحص", "Passed"],
  failed: ["يحتاج مراجعة", "Needs review"],
  unavailable: ["النتيجة غير متاحة", "Result unavailable"],
};

export function CurriculumSeoStatus({ status, en }: { status?: SeoStatus; en: boolean }) {
  const language = en ? 1 : 0;
  const report = status?.report;
  return (
    <div className="w-full text-sm">
      <strong>{en ? "Search visibility" : "فحص صفحات البحث"}</strong>
      {" · "}
      {labels[status?.state ?? "unavailable"][language]}
      {report && (
        <>
          {" · "}
          {report.checked} {en ? "pages checked" : "صفحة تم فحصها"}
          {report.failures > 0 && (
            <details>
              <summary>
                {report.failures} {en ? "issues" : "مشكلة"}
              </summary>
              <ul>
                {report.issues.map((issue, index) => (
                  <li key={index}>
                    {seoIssueLabels[issue.code][language]} · <bdi>{issue.locale}</bdi> ·{" "}
                    <code dir="ltr">{issue.path}</code>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  );
}
