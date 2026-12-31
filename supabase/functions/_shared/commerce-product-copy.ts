/** Presentation only: fulfillment remains in the verified payment ledger. */
export function commerceProductLabel(product: string, locale: string) {
  const arabic = locale !== "en";
  if (product === "pro" || product === "pro_plus")
    return arabic ? "اشتراك الذكاء الاصطناعي" : "AI subscription";
  const labels: Record<string, string> = {
    kids: arabic ? "مسارات كيدز" : "Masaarat Kids",
    academic: "Masaarat Academic",
    technical: "Masaarat TECH",
    lifetime_course: arabic ? "منهج واحد مدى الحياة" : "One curriculum for life",
    question_topup: arabic ? "١٠٠ سؤال إضافي" : "100 extra questions",
  };
  return labels[product] ?? product;
}
