import { z } from "zod";

const catalogue = z.string().min(1).max(100);
export const isWholeCurriculumCatalogue = (id: string) =>
  /^(ai:pro_plus|kids|technical:[^:]+|academic:[^:]+)$/.test(id);
const create = z.object({
  action: z.literal("create"),
  data: z
    .object({
      email: z.string().trim().email().max(254),
      grant_kind: z.enum(["comprehensive", "single_curriculum"]).optional(),
      scope_mode: z.enum(["all_published", "selected"]),
      catalogues: z.array(catalogue).max(100),
      duration_days: z.number().int().min(1).max(36500).nullable(),
      invitation: z.boolean(),
      locale: z.enum(["ar-EG", "ar-MSA", "ar-Gulf", "en"]),
      key: z.string().uuid(),
    })
    .strict()
    .refine(
      (d) => (d.scope_mode === "selected" ? d.catalogues.length > 0 : d.catalogues.length === 0),
      "Invalid catalogue scope",
    )
    .refine(
      (d) =>
        d.grant_kind !== "single_curriculum" ||
        (d.scope_mode === "selected" &&
          d.catalogues.length === 1 &&
          isWholeCurriculumCatalogue(d.catalogues[0])),
      "Select exactly one whole curriculum",
    ),
});
export const emailAccessInput = z.discriminatedUnion("action", [
  create,
  z.object({ action: z.literal("list"), data: z.object({}).strict() }),
  z.object({
    action: z.literal("revoke"),
    data: z.object({ id: z.string().uuid(), key: z.string().uuid() }).strict(),
  }),
  z.object({
    action: z.literal("extend"),
    data: z
      .object({
        id: z.string().uuid(),
        key: z.string().uuid(),
        duration_days: z.number().int().min(1).max(36500),
      })
      .strict(),
  }),
]);
export type EmailAccessInput = z.infer<typeof emailAccessInput>;
// Keep the shared import and connector schema unchanged. Only the web command
// accepts a replacement, bound to the current administrator and the source ID.
export const emailAccessCommandInput = z.union([
  emailAccessInput.and(z.object({ expectedAccountId: z.string().uuid().optional() })),
  z
    .object({
      action: z.literal("reissue"),
      data: z.object({ id: z.string().uuid() }).strict(),
      expectedAccountId: z.string().uuid(),
    })
    .strict(),
]);
export type EmailAccessCommandInput = z.infer<typeof emailAccessCommandInput>;
export type EmailAccessGrant = {
  id: string;
  recipient_email: string;
  grant_kind?: "comprehensive" | "single_curriculum";
  monthly_questions?: 100 | 300;
  scope_mode: "all_published" | "selected";
  catalogues: string[];
  duration_days: number | null;
  user_id: string | null;
  activated_at: string | null;
  ends_at: string | null;
  revoked_at: string | null;
  created_at: string;
  status: "pending_registration" | "active" | "expired" | "revoked";
  invitation_status: string | null;
  accept_before?: string | null;
  acceptance_expired?: boolean;
  has_reissue?: boolean;
  audit: {
    id: string;
    actor: string | null;
    action: string;
    details: Record<string, unknown>;
    created_at: string;
  }[];
};
export type EmailAccessData = {
  catalogues: { id: string; title: string; titles?: Record<string, string> }[];
  grants: EmailAccessGrant[];
};
export function emailAccessCopy(locale: string) {
  return locale === "en"
    ? {
        title: "Grant access by email",
        email: "Recipient email",
        scope: "Access scope",
        grantKind: "Invitation type",
        comprehensive: "Comprehensive invitation · 300 questions monthly",
        single: "One curriculum · 100 questions monthly",
        curriculum: "Choose one curriculum",
        choose: "Select a published curriculum",
        wholeAi: "Complete artificial intelligence curriculum",
        all: "All published lessons",
        selected: "Selected packages / catalogues",
        permanent: "Permanent",
        days: "Duration in days",
        duration: "Duration",
        invitation: "Send invitation email",
        invitationLanguage: "Invitation language",
        create: "Grant access",
        saved: "Grant saved",
        pending_registration: "Pending acceptance or registration",
        invitationExpired: "Acceptance deadline passed",
        acceptBefore: "Accept before",
        reissue: "Issue a new invitation with the same terms",
        reissueSaved: "A replacement invitation has been issued.",
        reissueError: "Could not confirm a replacement. Check the original invitation and its scope.",
        active: "Active",
        expired: "Expired",
        revoked: "Revoked",
        revoke: "Revoke",
        extend: "Extend",
        audit: "Audit history",
        search: "Search by email",
        filter: "Status",
        any: "All statuses",
        empty: "No grants",
        error: "Could not save or load grants. Refresh before retrying.",
        note: "No paid subscription is required. Access and monthly questions start on acceptance and last only while the invitation is valid. You can send separate curriculum invitations to the same email. Kids consent and child profiles remain required.",
        activation: "Activated",
        expiry: "Expires",
        mail: "Invitation",
        none: "Not requested",
        refresh: "Refresh",
        created: "Created",
        activated: "Activated",
        extended: "Extended",
      }
    : {
        title: "منح وصول بالبريد الإلكتروني",
        email: "بريد المستفيد",
        scope: "نطاق الوصول",
        grantKind: "نوع الدعوة",
        comprehensive: "دعوة شاملة · ٣٠٠ سؤال شهريًا",
        single: "منهج واحد · ١٠٠ سؤال شهريًا",
        curriculum: "اختيار منهج واحد",
        choose: "اختر منهجًا منشورًا",
        wholeAi: "منهج الذكاء الاصطناعي كاملًا",
        all: "كل الدروس المنشورة",
        selected: "باكدجات / كتالوجات محددة",
        permanent: "دائم",
        days: "المدة بالأيام",
        duration: "المدة",
        invitation: "إرسال دعوة بالبريد",
        invitationLanguage: "لغة الدعوة",
        create: "منح الوصول",
        saved: "تم حفظ المنحة",
        pending_registration: "بانتظار القبول أو التسجيل",
        invitationExpired: "انتهت مهلة القبول",
        acceptBefore: "القبول قبل",
        reissue: "إصدار دعوة جديدة بنفس الشروط",
        reissueSaved: "صدرت دعوة بديلة.",
        reissueError: "تعذّر تأكيد إصدار البديل. راجع حالة الدعوة الأصلية والمناهج المشمولة.",
        active: "نشط",
        expired: "منتهي",
        revoked: "ملغى",
        revoke: "إلغاء المنحة",
        extend: "تمديد",
        audit: "سجل التغييرات",
        search: "بحث بالبريد",
        filter: "الحالة",
        any: "كل الحالات",
        empty: "لا توجد منح",
        error: "تعذر حفظ المنح أو تحميلها. حدّث القائمة قبل إعادة المحاولة.",
        note: "لا يلزم اشتراك مدفوع. يبدأ الوصول وحصة الأسئلة الشهرية عند قبول الدعوة، ويستمران فقط طوال سريانها. يمكن إرسال دعوات مناهج منفصلة للبريد نفسه. يظل محتوى الأطفال مرتبطًا بموافقة ولي الأمر وملفات الأطفال.",
        activation: "تاريخ التفعيل",
        expiry: "تاريخ الانتهاء",
        mail: "الدعوة",
        none: "لم تُطلب",
        refresh: "تحديث",
        created: "إنشاء",
        activated: "تفعيل",
        extended: "تمديد",
      };
}

export function invitationImportCopy(locale: string) {
  const ar = {
    title: "استيراد دعوات المناهج",
    input: "بيانات الدعوات (JSON)",
    file: "رفع ملف الدعوات",
    help: "حتى ١٠٠٠ دعوة. حدد لكل صف البريد، نوع الدعوة، النطاق والمناهج، المدة بالأيام أو null للدائم، لغة الدعوة، وطلب إرسال البريد. يمكن تكرار البريد لدعوات مستقلة. استخدم النموذج وأسماء المناهج المتاحة أدناه.",
    template: "تنزيل نموذج",
    prepare: "مراجعة كل الدعوات",
    download: "تنزيل ملف الاستكمال",
    execute: "حفظ الدعوات / استكمال المحاولة",
    note: "نزّل ملف الاستكمال قبل الحفظ واحتفظ به بأمان؛ يحتوي على عناوين البريد. عند انقطاع العملية ارفع الملف نفسه، ولا تنشئ ملفًا جديدًا. تُحفظ كل دعوة بشكل مستقل. حفظ الدعوة لا يؤكد تسليم البريد.",
    pending: "لم تُحاول بعد",
    saved: "تم حفظ الدعوة",
    uncertain: "النتيجة غير مؤكدة — أعد المحاولة بنفس الملف",
    format: "الملف غير صالح: استخدم مصفوفة JSON من ١ إلى ١٠٠٠ صف، بحد أقصى مليوني حرف.",
    invalid: "حقول ناقصة أو غير صالحة. راجع النموذج ونوع الدعوة والنطاق والمدة واللغة.",
    catalogue: "منهج غير متاح أو مكرر داخل الدعوة.",
    key: "معرّف محاولة مكرر. لكل دعوة مستقلة معرّف مستقل.",
    row: "الصف",
    reset: "بدء قائمة أخرى",
    unavailable: "تعذر تحميل المناهج. حدّث الصفحة قبل المحاولة.",
  };
  if (locale === "en")
    return {
      title: "Import curriculum invitations",
      input: "Invitation data (JSON)",
      file: "Upload invitation file",
      help: "Up to 1,000 invitations. Each row explicitly specifies email, invitation type, scope and catalogues, duration in days or null for permanent, language, and whether to request email. Separate invitations may share an email. Use the template and available catalogue identifiers below.",
      template: "Download template",
      prepare: "Review all invitations",
      download: "Download resume file",
      execute: "Save invitations / retry remaining",
      note: "Download the resume file before saving and keep it private; it contains email addresses. After interruption, upload that same file instead of creating a new batch. Each invitation saves independently. Saved does not confirm email delivery.",
      pending: "Not attempted",
      saved: "Invitation saved",
      uncertain: "Result uncertain — retry with the same file",
      format: "Invalid file: use a JSON array of 1–1,000 rows, up to two million characters.",
      invalid:
        "Missing or invalid fields. Check the template, invitation type, scope, duration and language.",
      catalogue: "A catalogue is unavailable or repeated within this invitation.",
      key: "Repeated retry identifier. Separate invitations need separate identifiers.",
      row: "Row",
      reset: "Start another batch",
      unavailable: "Could not load catalogues. Refresh before retrying.",
    };
  if (locale === "ar-EG")
    return {
      ...ar,
      prepare: "راجع كل الدعوات",
      download: "نزّل ملف الاستكمال",
      execute: "احفظ الدعوات / كمّل المحاولة",
    };
  if (locale === "ar-Gulf")
    return {
      ...ar,
      prepare: "راجع جميع الدعوات",
      download: "حمّل ملف الاستكمال",
      execute: "احفظ الدعوات / أكمل المحاولة",
    };
  return ar;
}
