import { z } from "zod";
import catalog from "./catalog.json";
import { commandSchemas } from "@/lib/commerce/contracts";
import {
  McpFailure,
  emptyInput,
  jsonInput,
  area,
  locale,
  id,
  type JsonObject,
  type Principal,
  type Scope,
} from "./contracts";
import { nativeLoaders } from "./native-loaders.server";
import { callNative, type AppFetch } from "./native-transport.server";
import { userClient } from "./runtime.server";
import { customOperation } from "./custom.server";
import { nativeSchema } from "./native-schemas.server";

type Binding = {
  id: string;
  title: string;
  description: string;
  type: string;
  scope: string;
  write: boolean;
  target?: string;
  action?: string;
  shape?: string;
  envelope?: boolean;
  owner?: boolean;
  forced?: JsonObject;
  forcedData?: JsonObject;
  path?: string;
  reason?: string;
};
export const capabilityCatalog: readonly Binding[] = catalog;
const note = z.object({ recordId: z.string().uuid(), lesson: id });
const course = z.object({
  area,
  course: id,
  lesson: id,
  locale,
  profileId: z.string().uuid().optional(),
});

export function schemaFor(b: Binding): z.ZodType {
  if (b.type === "browser") return emptyInput;
  if (b.target === "commerceCommand") {
    if (b.id === "COM-MY-MAIL-PREFERENCES-GET") return emptyInput;
    return commandSchemas[b.action as keyof typeof commandSchemas];
  }
  if (b.id === "EXT-NOTICE-PREF-GET") return emptyInput;
  if (b.shape === "empty") return emptyInput;
  if (b.shape === "summary") return z.object({ area, course: id, locale }).strict();
  if (b.shape === "catalogue") return z.object({ locale }).strict();
  if (b.shape === "learning") {
    if (b.action === "records") return z.object({ locale }).strict();
    if (b.target === "learning_reports")
      return z.object({ subjectId: z.string().uuid().optional() }).strict();
    if (b.action === "detail" || b.action === "export")
      return z
        .object({ recordId: z.string().uuid(), before: z.string().datetime().optional() })
        .strict();
    if (b.action === "note") return note.strict();
    return note
      .extend({
        locale,
        content: z.string().max(5000),
        revision: z.number().int().nonnegative(),
        requestId: z.string().uuid(),
      })
      .strict();
  }
  if (b.shape === "curriculum") {
    if (b.action === "lesson") return course.strict();
    // Native SQL validates activities, attempt versions, answers, ownership and grading.
    return course
      .extend({
        version: z.string().regex(/^[a-f0-9]{64}$/),
        section: id,
        requestId: z.string().uuid(),
        attemptId: z.string().uuid().optional(),
        revision: z.number().int().nonnegative().optional(),
        submission: z.json().optional(),
      })
      .strict();
  }
  if (b.shape === "academic" || b.shape === "technical") {
    const quiz = b.shape === "technical" && ["quiz", "reset_quiz"].includes(b.action ?? "");
    return z
      .object({
        course: b.shape === "academic" ? id : id.optional(),
        lesson: b.action === "status" ? id.nullable().optional() : id,
        locale,
        data: jsonInput.default({}),
        ...(quiz
          ? { requestId: z.string().uuid(), expectedRevision: z.number().int().nonnegative() }
          : {}),
      })
      .strict();
  }
  if (b.type === "custom") return customOperation(b.id).input;
  if (b.type === "native") return nativeSchema(b);
  if (b.id === "EXT-ENT-SNAPSHOT") return emptyInput;
  if (b.id === "EXT-ENT-EVAL")
    return z.object({ resourceType: id, resourceId: id.optional() }).strict();
  const levelId = z.enum(["level-1", "level-2", "level-3"]);
  const childLesson = z.object({
    profileId: z.string().uuid(),
    levelId,
    lessonNumber: z.number().int().min(1).max(12),
    locale,
  });
  if (b.id === "PUB-KCAT") return z.object({ levelId, locale }).strict();
  if (b.id === "FAM-LESSON") return childLesson.strict();
  if (b.id === "FAM-QUIZ")
    return childLesson
      .extend({
        questionId: z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/),
        selectedIndex: z.number().int().nonnegative(),
        requestId: z.string().uuid(),
      })
      .strict();
  if (b.id === "FAM-HELP")
    return childLesson.extend({ hintId: z.string().regex(/^hint-[1-9][0-9]?$/) }).strict();
  if (b.id === "AI-NATIVE")
    return z
      .object({
        requestId: z.string().uuid(),
        query: z.string().trim().min(1).max(2000),
        conversationHistory: z
          .array(
            z.object({ question: z.string().max(2000), answer: z.string().max(12000) }).strict(),
          )
          .max(6)
          .optional(),
        learnerContext: z
          .object({
            locale,
            currentPath: id,
            currentModule: id.nullable().optional(),
            currentLesson: id,
          })
          .strict(),
      })
      .strict();
  throw new Error(`Missing explicit MCP input contract: ${b.id}`);
}

export function nativeInput(b: Binding, input: JsonObject, principal: Principal) {
  const data = { ...input };
  if (
    ["AI-KIDS", "AI-CARD"].includes(b.id) &&
    (data.scope as JsonObject)?.area !== (b.id === "AI-KIDS" ? "kids" : "technical")
  )
    throw new McpFailure("MCP_FIXED_OPERATION");
  if (b.owner && !b.envelope) {
    if (data.expectedAccountId !== undefined && data.expectedAccountId !== principal.userId)
      throw new McpFailure("MCP_ACCOUNT_CHANGED", 403);
    data.expectedAccountId = principal.userId;
  }
  for (const [key, value] of Object.entries(b.forced ?? {})) {
    if (data[key] !== undefined && data[key] !== value) throw new McpFailure("MCP_FIXED_OPERATION");
    data[key] = value;
  }
  for (const [key, value] of Object.entries(b.forcedData ?? {})) {
    if (data[key] !== undefined && data[key] !== value) throw new McpFailure("MCP_FIXED_OPERATION");
    data[key] = value;
  }
  if (b.envelope)
    return { action: b.action, data, ...(b.owner ? { expectedAccountId: principal.userId } : {}) };
  return data;
}

export function rpcInput(b: Binding, input: JsonObject, principal: Principal): JsonObject {
  switch (b.shape) {
    case "empty":
      return {};
    case "summary":
      return { p_area: input.area, p_course: input.course, p_locale: input.locale };
    case "catalogue":
      return { p_locale: input.locale };
    case "learning":
      return {
        p_action: b.action,
        p_data: { ...input, ...(b.action === "records" ? { readOnly: true } : {}) },
      };
    case "curriculum":
      return {
        p_action: b.action,
        p_data: { ...input, ...(b.action === "lesson" ? { readOnly: true } : {}) },
      };
    case "academic":
      return {
        p_action: b.action,
        p_course: input.course,
        p_lesson: input.lesson ?? null,
        p_locale: input.locale,
        p_data: input.data,
      };
    case "technical": {
      const data = { ...(input.data as JsonObject) };
      if ("_technicalCommand" in data) throw new McpFailure("MCP_FIXED_OPERATION");
      if (["quiz", "reset_quiz"].includes(b.action ?? ""))
        data._technicalCommand = {
          actorId: principal.userId,
          requestId: input.requestId,
          expectedRevision: input.expectedRevision,
        };
      return {
        p_action: b.action,
        p_lesson: input.lesson ?? null,
        p_locale: input.locale,
        p_data: data,
      };
    }
    default:
      throw new McpFailure("MCP_UNBOUND_OPERATION", 503);
  }
}

function buildDefinitions() {
  return capabilityCatalog
    .filter((b) => b.type !== "internal")
    .map((binding) => {
      const input = schemaFor(binding);
      return {
        binding,
        definition: {
          id: binding.id,
          title: binding.title,
          description: binding.description,
          scope: binding.scope as Scope,
          write: binding.write,
          input,
          inputSchema: z
            .object({
              input,
              approvalId: z
                .string()
                .regex(/^[A-Za-z0-9_-]{43}$/)
                .optional(),
            })
            .strict(),
        },
      };
    });
}

let definitions: ReturnType<typeof buildDefinitions> | undefined;

// Only static metadata and schemas live across requests. Never cache a request's
// dispatcher: it closes over that Worker's current execution context.
function getDefinitions() {
  try {
    return (definitions ??= buildDefinitions());
  } catch {
    throw new McpFailure("MCP_UNAVAILABLE", 503);
  }
}

export function hasOperation(id: unknown) {
  return getDefinitions().some(({ definition }) => definition.id === id);
}

export function buildOperations(origin: string, dispatch: AppFetch) {
  return getDefinitions().map(({ binding: b, definition }) => ({
    ...definition,
    run: async (input: JsonObject, principal: Principal) => {
      if (b.type === "browser")
        return {
          kind: "browser_step",
          url: new URL(b.path!, origin).href,
          explanation: b.reason,
          performed: false,
        };
      if (b.type === "native")
        return callNative(
          await nativeLoaders[b.target!](),
          nativeInput(b, input, principal),
          principal.token,
          origin,
          dispatch,
        );
      if (b.type === "rpc") {
        const result = await userClient(principal.token).rpc(
          b.target!,
          rpcInput(b, input, principal),
        );
        if (result.error) throw new McpFailure("MCP_NATIVE_REJECTED", 409);
        return result.data;
      }
      if (b.type === "edge") {
        const payload = nativeInput(b, input, principal);
        const result = await userClient(principal.token).functions.invoke(b.target!, {
          body: payload,
          headers: { Authorization: `Bearer ${principal.token}` },
        });
        if (result.error) throw new McpFailure("MCP_NATIVE_REJECTED", 409);
        return result.data;
      }
      if (b.type === "custom") return customOperation(b.id).run(input, principal, origin, dispatch);
      throw new McpFailure("MCP_UNBOUND_OPERATION", 503);
    },
  }));
}
