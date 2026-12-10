import { z } from "zod";
import { area, locale, id, emptyInput } from "./contracts";
import { InputSchema as quiz } from "@/lib/quiz-attempt.functions";
import {
  InputSchema as evaluate,
  RevealInputSchema as reveal,
} from "@/lib/mission-ai-evaluation.functions";
import { Input as skip } from "@/lib/mission-skip.functions";
import { question } from "@/lib/academic-education/assistant.functions";
import { cardQuestionSchema } from "@/lib/card-assistant/assistant.functions";
import { listUsersInput } from "@/lib/admin.functions";
import { createSchema, updateSchema, logCompletedSchema } from "@/lib/roadmap.functions";
import { activationInput, rollbackInput } from "@/lib/rag-production-lifecycle.functions";
import { runSeedInput } from "@/lib/assistant-seed.functions";
import { currentRagRequestSchema } from "@/lib/rag-current-release.functions";
import { curriculumJourneyInput, curriculumPositionInput } from "@/lib/course-system/intake/client";
import { phoneAdminInput } from "@/lib/communications/phone-admin";
import {
  contactAdministrationFilter,
  contactWithdrawalInput,
  contactManualClosureInput,
} from "@/lib/contact-automation-admin";
import { liveOfferAdminSchema } from "@/lib/billing/live/admin-offer-contracts";
import { freeAccessInput } from "@/lib/commerce/free-access";
import { emailAccessInput } from "@/lib/commerce/email-access";
import { groups } from "@/lib/seo/outline";

const uuid = z.string().uuid();
const owner = { expectedAccountId: uuid };
const native: Record<string, z.ZodType> = {
  fetchOutline: z.object({ group: z.enum(groups), locale, id }),
  fetchDirectory: z.object({ area, locale }),
  getContactSubmissionState: z.object({
    attemptId: uuid,
    recoveryToken: z.string().regex(/^[0-9a-f]{64}$/),
  }),
  uploadCommerceReceipt: z.object({
    orderId: uuid,
    mime: z.enum(["image/jpeg", "image/png", "application/pdf"]),
    base64: z
      .string()
      .min(12)
      .max(7_000_000)
      .regex(/^[A-Za-z0-9+/]*={0,2}$/),
  }),
  curriculumPosition: curriculumPositionInput,
  submitQuizAttempt: quiz,
  evaluateMissionWithAI: evaluate,
  revealModelMissionAnswer: reveal,
  skipMissionServer: skip,
  completeNativeLesson: z.object({ ...owner, lessonId: id, locale }),
  createLearningReport: z.object({
    requestId: uuid,
    sourceKey: z.string().min(1).max(240),
    subjectId: uuid,
    locale,
  }),
  runWowPath: z.object({
    pathId: z.enum(["business", "creator", "analyst", "automator", "builder"]),
    idea: z.string().min(2).max(200),
  }),
  readCurriculumJourney: curriculumJourneyInput,
  getAccountSubscriptions: z.object(owner),
  getCommercialInvitations: z.object(owner),
  acceptCommercialInvitation: z.object({ ...owner, invitationId: uuid }),
  getLessonAssistantAccess: z.object({ pathId: id, lessonId: id }),
  getAssistantQuestionBalance: z.object({ ...owner, area, course: id, childId: uuid.nullable() }),
  askAcademicAssistant: question,
  askCardAssistant: cardQuestionSchema,
  askCurriculumAssistant: z.object({
    ...owner,
    area,
    course: id,
    lesson: id,
    locale,
    profileId: uuid.optional(),
    query: z.string().trim().min(1).max(2000),
    requestId: uuid,
    history: z
      .array(z.object({ question: z.string().max(2000), answer: z.string().max(12000) }))
      .max(6)
      .optional(),
  }),
  listUsers: listUsersInput,
  configurePhoneAdministration: phoneAdminInput,
  getContactAutomationAdministration: contactAdministrationFilter,
  withdrawContactProcessing: contactWithdrawalInput,
  closeContactIntakeManually: contactManualClosureInput,
  indexCardAssistant: z.object({
    area: z.enum(["kids", "technical"]),
    cardId: id,
    offset: z.number().int().min(0).max(100000),
    batchSize: z.number().int().min(1).max(2).default(1),
  }),
  indexAcademicAssistant: z.object({
    courseId: z.string().regex(/^AC-[A-Z0-9]+$/),
    offset: z.number().int().min(0).max(100000),
    batchSize: z.number().int().min(1).max(4).default(2),
  }),
  runAssistantSeed: runSeedInput,
  getRoadmapItem: z.object({ id: uuid }),
  createRoadmapItem: createSchema,
  updateRoadmapItem: updateSchema,
  deleteRoadmapItem: z.object({ id: uuid }),
  logCompletedWork: logCompletedSchema,
  downloadDnaReport: z.object({ path: z.string().min(1).max(200) }),
  deleteDnaReport: z.object({ path: z.string().min(1).max(200) }),
  activateAuthorizedRagIndexVersion: activationInput,
  rollbackAuthorizedRagIndexVersion: rollbackInput,
  runCurrentRagRelease: currentRagRequestSchema,
  previewCommerceInvitation: z.object({ id: uuid }),
  dispatchCommerceInvitations: z.object({ groupId: uuid }),
  liveOfferAdmin: liveOfferAdminSchema,
  freeAccessCommand: freeAccessInput,
  emailAccessCommand: emailAccessInput,
  curriculumAdmin: z.discriminatedUnion("action", [
    z.object({ action: z.literal("list") }),
    z.object({ action: z.literal("stage"), raw: z.string().min(2).max(8_000_000) }),
    z.object({
      action: z.enum(["review", "approve"]),
      area,
      course: id,
      version: z.string().regex(/^[a-f0-9]{64}$/),
      reviewed: z.boolean().optional(),
      expectedActive: z.string().nullable().optional(),
    }),
  ]),
  accessNoticeCommand: z.discriminatedUnion("action", [
    z.object({
      action: z.literal("preferences"),
      data: z.object({ opted_in: z.boolean().optional() }),
    }),
    z.object({ action: z.literal("status"), data: z.object({ source_id: uuid }) }),
    z.object({ action: z.literal("queue_public_coupon"), data: z.object({ id: uuid }) }),
  ]),
};
for (const name of [
  "assertLearnerSession",
  "getAccountPhone",
  "getDueReviews",
  "getAdminOverview",
  "getAdminActivity",
  "getAdminInsights",
  "getCommunicationsReadiness",
  "getPhoneAdministration",
  "getNativePreparationCards",
  "previewAssistantSeed",
  "listRoadmapItems",
  "getRoadmapPhaseStats",
  "generateDnaReport",
  "listDnaReports",
  "getRagImportStatus",
  "initializeOrResumeRagImport",
  "executeNextRagImportBatch",
  "validateRagImportStaging",
  "getRagImportEvidence",
  "getCurrentRagRelease",
])
  native[name] = emptyInput;

export function nativeSchema(binding: {
  target?: string;
  action?: string;
  envelope?: boolean;
  owner?: boolean;
  forced?: Record<string, unknown>;
}) {
  let schema = native[binding.target ?? ""];
  if (!schema) throw new Error(`Missing native input contract: ${binding.target}`);
  if (schema instanceof z.ZodDiscriminatedUnion) {
    const action = binding.action ?? binding.forced?.action;
    const match = schema.options.find(
      (option) => option instanceof z.ZodObject && option.shape.action.safeParse(action).success,
    );
    if (!match) throw new Error(`Missing native action: ${binding.target}`);
    schema = match as z.ZodType;
  }
  if (binding.envelope && schema instanceof z.ZodObject) return schema.shape.data as z.ZodType;
  if (schema instanceof z.ZodObject) {
    const fields = { ...schema.shape };
    for (const key of Object.keys(binding.forced ?? {})) delete fields[key];
    if (binding.owner) delete fields.expectedAccountId;
    // Existing handlers reapply the complete native refinements after the fixed
    // action and verified owner have been inserted. The MCP schema describes only
    // caller-controlled fields; it cannot redefine the native contract.
    return z.object(fields).strict();
  }
  return schema;
}
