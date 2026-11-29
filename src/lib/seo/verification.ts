export const SEO_ENDPOINT = "https://masaarat.ai/api/public/curriculum-seo";
export const seoIssueLabels = {
  sitemap: ["تعذرت قراءة خريطة الموقع", "Sitemap unavailable"],
  missing: ["الرابط ناقص من خريطة الموقع", "Missing sitemap URL"],
  unexpected: ["رابط إضافي في خريطة الموقع", "Unexpected sitemap URL"],
  response: ["تعذر فتح الصفحة", "Page unavailable"],
  canonical: ["الرابط الأساسي غير مطابق", "Incorrect canonical URL"],
  title: ["عنوان الصفحة غير مطابق", "Incorrect page title"],
  description: ["وصف الصفحة غير مطابق", "Incorrect description"],
  schema: ["البيانات المنظمة غير مطابقة", "Incorrect structured data"],
  link: ["فهرس دروس المنهج غير مطابق", "Incorrect lesson link"],
  noindex: ["الصفحة تمنع الفهرسة", "Page blocks indexing"],
  retired: ["الصفحة المسحوبة ما زالت متاحة", "Withdrawn URL still available"],
  incomplete: ["الفحص محتاج إعادة المحاولة", "Check needs another attempt"],
} as const;
export type SeoStatus = {
  area: string;
  course: string;
  version: string;
  state: "pending" | "checking" | "passed" | "failed";
  report: {
    checked: number;
    failures: number;
    issues: { locale: string; path: string; code: keyof typeof seoIssueLabels }[];
  } | null;
};
