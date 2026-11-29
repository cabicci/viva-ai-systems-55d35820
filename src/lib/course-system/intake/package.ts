import { z } from "zod";
import { canonicalizeCourseJson } from "../admission/canonicalize";
import { COURSE_AREAS } from "../contract";

export const INTAKE_VERSION = "masaarat-intake-v1" as const;
export const intakeCanonical = (input: unknown) =>
  canonicalizeCourseJson(input, { maxDepth: 40, maxUtf8Bytes: 8_000_000, maxNodes: 200000 });
export const intakeLocales = ["ar-EG", "ar-MSA", "ar-Gulf", "en"] as const;
export const sectionKinds = [
  "explanation",
  "example",
  "video",
  "questions",
  "exam",
  "mission",
  "practice",
  "faq",
  "downloads",
] as const;
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,79}$/);
const text = z.string().trim().min(1).max(20000);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const locale = z.enum(intakeLocales);
const localized = z.partialRecord(locale, text).refine((x) => Object.keys(x).length > 0);
const publicCopy = z.partialRecord(locale, z.string().trim().min(1).max(360));
const asset = z
  .object({
    id,
    sha256: digest,
    label: text,
    // Only reviewed, already hosted media. No arbitrary HTML/iframes, local paths,
    // bearer tokens, provider credentials or automatic uploads in course packages.
    url: z
      .string()
      .url()
      .max(2000)
      .refine((value) => {
        const u = new URL(value);
        return (
          u.protocol === "https:" &&
          !u.username &&
          !u.password &&
          !u.search &&
          !u.hash &&
          (u.hostname === "masaarat.ai" ||
            u.hostname.endsWith(".b-cdn.net") ||
            u.hostname === "iframe.mediadelivery.net")
        );
      })
      .optional(),
    storage: z
      .object({
        bucket: z.enum(["academic-downloads", "technical-downloads"]),
        path: z
          .string()
          .max(500)
          .regex(/^[A-Za-z0-9][A-Za-z0-9/_-]*\.(?:pdf|png|jpg|jpeg|webp|wav)$/),
      })
      .strict()
      .optional(),
    type: z.enum(["video", "pdf", "worksheet", "file", "image"]),
    caption: text.optional(),
  })
  .strict()
  .superRefine((a, c) => {
    if (
      (a.type === "video" && (!a.url || a.storage)) ||
      (a.type !== "video" && (!a.storage || a.url))
    )
      c.addIssue({
        code: "custom",
        message: "Videos use reviewed hosting; downloadable files use private storage",
      });
    if (
      a.type === "image" &&
      (!a.caption || !a.storage || !/\.(png|jpg|jpeg|webp)$/.test(a.storage.path))
    )
      c.addIssue({
        code: "custom",
        message: "Images require a reviewed private file and its disclosure caption",
      });
    if (
      a.type !== "image" &&
      a.storage &&
      !a.storage.path.endsWith(".pdf") &&
      !(a.type === "file" && a.storage.path.endsWith(".wav"))
    )
      c.addIssue({
        code: "custom",
        message: "Downloads require a reviewed PDF or a WAV audio file",
      });
  });
const field = z
  .object({
    id,
    label: text,
    input: z.enum(["text", "number", "choice"]).optional(),
    options: z
      .array(z.object({ id, label: text }).strict())
      .min(2)
      .max(12)
      .optional(),
    minimum: z.number().finite().optional(),
    exclusiveMinimum: z.boolean().optional(),
  })
  .strict()
  .superRefine((f, c) => {
    if (
      (f.input === "choice") !== !!f.options ||
      (f.options && new Set(f.options.map((x) => x.id)).size !== f.options.length)
    )
      c.addIssue({ code: "custom", message: "Choice fields require distinct authored options" });
    if (
      (f.minimum !== undefined && f.input !== "number") ||
      (f.exclusiveMinimum !== undefined && f.minimum === undefined)
    )
      c.addIssue({
        code: "custom",
        message: "Only numeric inputs have authored minimum constraints",
      });
  });
type Arithmetic =
  | number
  | { field: string }
  | { choice: string; factors: { value: string; factor: number }[] }
  | { op: "add" | "multiply" | "divide"; args: Arithmetic[] };
const arithmetic: z.ZodType<Arithmetic> = z.lazy(() =>
  z.union([
    z.number().finite(),
    z.object({ field: id }).strict(),
    z
      .object({
        choice: id,
        factors: z
          .array(z.object({ value: id, factor: z.number().positive().finite() }).strict())
          .min(2)
          .max(12),
      })
      .strict(),
    z
      .object({
        op: z.enum(["add", "multiply", "divide"]),
        args: z.array(arithmetic).min(2).max(8),
      })
      .strict(),
  ]),
);
const training = z
  .object({
    outputs: z
      .array(
        z
          .object({
            field: id,
            expression: arithmetic,
            unitField: id.optional(),
            unitValue: id.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(10),
    prerequisites: z
      .array(z.object({ field: id, value: text }).strict())
      .max(10)
      .default([]),
    support: text,
  })
  .strict();
const question = z.object({ id, prompt: text, options: z.array(text).min(2).max(10) }).strict();
const section = z
  .object({
    id,
    kind: z.enum(sectionKinds),
    title: text,
    paragraphs: z.array(text).max(100).default([]),
    questions: z.array(question).max(100).default([]),
    assets: z.array(id).max(30).default([]),
    fields: z.array(field).max(30).default([]),
    required: z.boolean(),
    completion: z.enum(["read", "view", "pass", "submit", "review"]),
    passPercent: z.number().int().min(1).max(100).optional(),
    durationMinutes: z.number().int().min(1).max(1440).optional(),
    training: training.optional(),
  })
  .strict()
  .superRefine((s, c) => {
    const check = (ok: boolean, message: string) => {
      if (!ok) c.addIssue({ code: "custom", message });
    };
    const assessment = s.kind === "questions" || s.kind === "exam";
    const quiz = assessment && s.completion === "pass";
    check(
      !s.training || (s.kind === "practice" && s.completion === "review"),
      "Training feedback is ungraded practice requiring separate review",
    );
    check(
      s.durationMinutes === undefined || assessment,
      "Only an authored assessment may define an examination duration",
    );
    check(quiz === s.questions.length > 0, "Scored questions require server grading");
    check(
      !assessment || ["pass", "submit", "review"].includes(s.completion),
      "Assessments require grading or a reviewed submission rule",
    );
    check(
      quiz === (s.passPercent !== undefined),
      "A reviewed pass threshold is required for automatic grading only",
    );
    check(
      !["submit", "review"].includes(s.completion) || s.fields.length > 0,
      "Written and practical submissions require fields",
    );
    check(
      !["mission", "practice"].includes(s.kind) || ["submit", "review"].includes(s.completion),
      "Practice requires submission or review; viewing is not competence",
    );
    check(
      !["explanation", "example", "faq"].includes(s.kind) || s.completion === "read",
      "Instruction uses explicit reading completion",
    );
    check(
      !["video", "downloads"].includes(s.kind) || (s.assets.length > 0 && s.completion === "view"),
      "Media requires reviewed assets",
    );
    check(
      !s.fields.length || (["mission", "practice", "questions", "exam"].includes(s.kind) && !quiz),
      "Submission fields require a written or practical activity",
    );
    check(
      s.paragraphs.length > 0 || s.questions.length > 0 || s.assets.length > 0,
      "Empty sections are not imported",
    );
  });
const lesson = z
  .object({
    id,
    title: localized,
    publicObjective: publicCopy.optional(),
    content: z.partialRecord(
      locale,
      z
        .object({ sections: z.array(section).min(1).max(30), assets: z.array(asset).max(60) })
        .strict(),
    ),
  })
  .strict();
const station = z.object({ id, title: localized, steps: z.array(lesson).min(1).max(100) }).strict();
const key = z.object({ questionId: id, correctIndex: z.number().int().min(0).max(9) }).strict();
const rubric = z
  .object({
    sectionId: id,
    fieldId: id,
    criterion: text,
    critical: z.boolean().optional(),
    answerId: id.optional(),
  })
  .strict();

export const intakePackageSchema = z
  .object({
    schemaVersion: z.literal(INTAKE_VERSION),
    area: z.enum(COURSE_AREAS),
    id,
    title: localized,
    publicSummary: publicCopy.optional(),
    locales: z.array(locale).min(1).max(4),
    source: z.object({ reference: text, sha256: digest }).strict(),
    stations: z.array(station).min(1).max(100),
    // No invented grading rules: protected keys must be supplied by the author.
    assessmentKeys: z
      .array(
        z
          .object({
            lessonId: id,
            locale,
            keys: z.array(key).max(500),
            rubrics: z.array(rubric).max(500).optional(),
          })
          .strict(),
      )
      .max(4000),
    notesEnabled: z.literal(true).default(true),
  })
  .strict();
export type IntakePackage = z.infer<typeof intakePackageSchema>;
export type IntakeSection = z.infer<typeof section>;
export type IntakeLesson = z.infer<typeof lesson>;
export type PublicIntake = Omit<IntakePackage, "assessmentKeys" | "source">;

function unique(values: string[], at: string) {
  if (new Set(values).size !== values.length) throw new Error(`INTAKE_DUPLICATE:${at}`);
}
/** Fixed instruction order; remaining activity order is the author's own order. */
export function orderedSections(sections: IntakeSection[]): IntakeSection[] {
  const rank = (s: IntakeSection) =>
    ["explanation", "example", "video"].includes(s.kind)
      ? ["explanation", "example", "video"].indexOf(s.kind)
      : 3;
  return sections
    .map((s, i) => ({ s, i }))
    .sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i)
    .map((x) => x.s);
}

export function validateIntake(input: unknown): IntakePackage {
  // Also rejects executable descriptors, class instances and malformed Unicode.
  intakeCanonical(input);
  const p = intakePackageSchema.parse(normalizeHierarchy(input));
  if (["ai", "kids", "furniture", "level-1", "level-2", "level-3", "AC-BUS"].includes(p.id))
    throw new Error("INTAKE_EXISTING_COURSE_USE_EXISTING_AUTHORITY");
  unique(p.locales, "locales");
  unique(
    p.stations.map((s) => s.id),
    "stations",
  );
  const steps = p.stations.flatMap((s) => s.steps);
  if (steps.length > 1000) throw new Error("INTAKE_SCOPE_LIMIT");
  unique(
    steps.map((s) => s.id),
    "steps",
  );
  const exactLocales = (x: object) => {
    if (Object.keys(x).sort().join() !== p.locales.slice().sort().join())
      throw new Error("INTAKE_LOCALE_INCOMPLETE");
  };
  const checkPublicLocales = (copy?: Record<string, string>) => {
    if (copy && Object.keys(copy).some((key) => !p.locales.some((locale) => locale === key)))
      throw new Error("INTAKE_PUBLIC_LOCALE_INVALID");
  };
  exactLocales(p.title);
  checkPublicLocales(p.publicSummary);
  p.stations.forEach((s) => exactLocales(s.title));
  unique(
    p.assessmentKeys.map((k) => `${k.lessonId}:${k.locale}`),
    "assessmentKeys",
  );
  const usedKeys = new Set<string>();
  for (const step of steps) {
    exactLocales(step.title);
    checkPublicLocales(step.publicObjective);
    exactLocales(step.content);
    let shape: string | null = null;
    for (const lang of p.locales) {
      const content = step.content[lang]!;
      unique(
        content.sections.map((s) => s.id),
        `${step.id}.sections`,
      );
      unique(
        content.assets.map((a) => a.id),
        `${step.id}.assets`,
      );
      for (const a of content.assets)
        if (a.storage && !a.storage.path.startsWith(`${p.area}/${p.id}/`))
          throw new Error("INTAKE_ASSET_SCOPE_MISMATCH");
      const questions = content.sections.flatMap((s) => s.questions);
      unique(
        questions.map((q) => q.id),
        `${step.id}.questions`,
      );
      const marking = p.assessmentKeys.find((k) => k.lessonId === step.id && k.locale === lang);
      const keys = marking?.keys ?? [];
      const rubrics = marking?.rubrics ?? [];
      if (keys.length || rubrics.length) usedKeys.add(`${step.id}:${lang}`);
      unique(
        rubrics.map((r) => `${r.sectionId}:${r.fieldId}`),
        `${step.id}.rubrics`,
      );
      for (const r of rubrics) {
        const s = content.sections.find((x) => x.id === r.sectionId);
        const f = s?.fields.find((x) => x.id === r.fieldId);
        if (
          !f ||
          s?.completion !== "review" ||
          (r.answerId && !f.options?.some((o) => o.id === r.answerId))
        )
          throw new Error("INTAKE_RUBRIC_SCOPE_MISMATCH");
      }
      unique(
        keys.map((k) => k.questionId),
        `${step.id}.keys`,
      );
      if (
        keys.length !== questions.length ||
        questions.some(
          (q) => !keys.some((k) => k.questionId === q.id && k.correctIndex < q.options.length),
        )
      )
        throw new Error("INTAKE_ASSESSMENT_KEYS_INCOMPLETE");
      for (const s of content.sections) {
        if (s.assets.some((a) => !content.assets.some((found) => found.id === a)))
          throw new Error("INTAKE_ASSET_MISSING");
        if (
          s.kind === "video" &&
          s.assets.some((a) => content.assets.find((found) => found.id === a)?.type !== "video")
        )
          throw new Error("INTAKE_ASSET_TYPE");
        unique(
          s.fields.map((f) => f.id),
          `${step.id}.${s.id}.fields`,
        );
        if (s.training) {
          const numeric = new Set(s.fields.filter((f) => f.input === "number").map((f) => f.id));
          const referenced = new Set<string>();
          let nodes = 0;
          const inspect = (e: Arithmetic, depth = 0): void => {
            if (++nodes > 200 || depth > 8) throw new Error("INTAKE_TRAINING_SCOPE_LIMIT");
            if (typeof e === "number") return;
            if ("field" in e) {
              if (!numeric.has(e.field)) throw new Error("INTAKE_TRAINING_FIELD");
              referenced.add(e.field);
              return;
            }
            if ("choice" in e) {
              const options = s.fields.find((f) => f.id === e.choice)?.options;
              if (
                !options ||
                e.factors
                  .map((f) => f.value)
                  .sort()
                  .join() !==
                  options
                    .map((o) => o.id)
                    .sort()
                    .join()
              )
                throw new Error("INTAKE_TRAINING_UNIT_FACTORS");
              return;
            }
            if (e.op === "divide" && e.args.length !== 2)
              throw new Error("INTAKE_TRAINING_DIVISION");
            e.args.forEach((a) => inspect(a, depth + 1));
          };
          unique(
            s.training.outputs.map((o) => o.field),
            `${step.id}.${s.id}.training`,
          );
          for (const o of s.training.outputs) {
            if (
              !numeric.has(o.field) ||
              !!o.unitField !== !!o.unitValue ||
              (o.unitField &&
                !s.fields
                  .find((f) => f.id === o.unitField)
                  ?.options?.some((v) => v.id === o.unitValue))
            )
              throw new Error("INTAKE_TRAINING_OUTPUT");
            inspect(o.expression);
          }
          if (s.training.outputs.some((o) => referenced.has(o.field)))
            throw new Error("INTAKE_TRAINING_ANSWER_REFERENCE");
          for (const req of s.training.prerequisites)
            if (!s.fields.find((f) => f.id === req.field)?.options?.some((o) => o.id === req.value))
              throw new Error("INTAKE_TRAINING_PREREQUISITE");
        }
      }
      // IDs, activities, completion and grading meaning cannot silently vary by language.
      const current = intakeCanonical(
        content.sections.map((s) => ({
          id: s.id,
          kind: s.kind,
          required: s.required,
          completion: s.completion,
          passPercent: s.passPercent ?? null,
          durationMinutes: s.durationMinutes ?? null,
          fields: s.fields.map((f) => ({
            id: f.id,
            input: f.input ?? "text",
            options: f.options?.map((o) => o.id) ?? [],
            minimum: f.minimum ?? null,
            exclusiveMinimum: f.exclusiveMinimum ?? false,
          })),
          training: s.training
            ? { outputs: s.training.outputs, prerequisites: s.training.prerequisites }
            : null,
          rubrics: rubrics
            .filter((r) => r.sectionId === s.id)
            .map((r) => ({
              fieldId: r.fieldId,
              critical: r.critical ?? null,
              answerId: r.answerId ?? null,
            })),
          questions: s.questions.map((q) => [
            q.id,
            q.options.length,
            keys.find((k) => k.questionId === q.id)?.correctIndex,
          ]),
        })),
      );
      if (shape !== null && current !== shape) throw new Error("INTAKE_LOCALE_MODEL_MISMATCH");
      shape = current;
      content.sections = orderedSections(content.sections);
    }
  }
  if (
    p.assessmentKeys.some(
      (k) =>
        (k.keys.length === 0 && !k.rubrics?.length) || !usedKeys.has(`${k.lessonId}:${k.locale}`),
    )
  )
    throw new Error("INTAKE_UNUSED_KEYS");
  return p;
}

/** Map only known structural names. Source arrays retain their exact order;
 * ambiguous aliases and unrecognized content remain errors, never guesses. */
function normalizeHierarchy(input: unknown): unknown {
  const row = (value: unknown): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("INTAKE_STRUCTURE_INVALID");
    return { ...value };
  };
  const alias = (value: Record<string, unknown>, target: string, names: string[]) => {
    const present = [target, ...names].filter((k) => Object.hasOwn(value, k));
    if (present.length > 1) throw new Error(`INTAKE_AMBIGUOUS_STRUCTURE:${target}`);
    if (present.length && present[0] !== target) {
      value[target] = value[present[0]];
      delete value[present[0]];
    }
  };
  const p = row(input);
  alias(p, "stations", ["modules", "chapters"]);
  alias(p, "id", ["courseId", "cardId"]);
  if (Array.isArray(p.stations))
    p.stations = p.stations.map((value) => {
      const station = row(value);
      alias(station, "steps", ["lessons"]);
      return station;
    });
  return p;
}

export function publicIntake(p: IntakePackage): PublicIntake {
  // Revalidate then select explicitly. Do not recursively scrub secrets by name.
  const safe = validateIntake(p);
  return {
    schemaVersion: safe.schemaVersion,
    area: safe.area,
    id: safe.id,
    title: safe.title,
    ...(safe.publicSummary && { publicSummary: safe.publicSummary }),
    locales: safe.locales,
    stations: safe.stations,
    notesEnabled: safe.notesEnabled,
  };
}
export function intakeModel(p: IntakePackage) {
  const kinds = new Set(
    p.stations.flatMap((s) =>
      s.steps.flatMap((step) => step.content[p.locales[0]]!.sections.map((x) => x.kind)),
    ),
  );
  return {
    activities: [
      "reading",
      ...(p.notesEnabled ? ["notes"] : []),
      ...(kinds.has("mission") ? ["mission"] : []),
      ...(kinds.has("questions") ? ["questions"] : []),
      ...(kinds.has("exam") ? ["exam"] : []),
      ...(kinds.has("practice") ? ["practice"] : []),
    ],
    completion: {
      authority: "curriculum_command",
      required: p.stations.flatMap((s) =>
        s.steps.flatMap((step) =>
          step.content[p.locales[0]]!.sections.filter((x) => x.required).map((x) => ({
            lesson: step.id,
            section: x.id,
            rule: x.completion,
          })),
        ),
      ),
      mastery_inferred: false,
    },
  };
}
