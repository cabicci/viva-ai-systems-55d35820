import { successfulQuestionRpc, QUESTION_ID } from "./helpers/question-ledger";
// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { handleAssistantRuntimeRequest, insufficientGroundingMessage, type AssistantRuntimeDeps,
  type BillingRpcResult, type LlmResult } from "../../../supabase/functions/assistant-runtime/handler.ts";
import { currentSample, CURRENT_CHUNKS } from "./helpers/current-assistant-corpus";
import { callDirectAssistantModel } from "../../../supabase/functions/assistant-runtime/direct-model";

const locales = ["ar-EG", "ar-MSA", "ar-Gulf", "en"] as const;
function fixture(locale: string = "ar-EG") {
  const records = CURRENT_CHUNKS.filter(c => c.locale === locale && c.trackId === "intro").slice(0, 2);
  const chunks = records.map(c => currentSample(c.chunkId));
  let allowed = true, attempt = 0;
  const deps: AssistantRuntimeDeps = {
    verifyJwt: vi.fn(async () => ({ ok: true as const, userId: "learner-fixture" })),
    consumeRateLimit: vi.fn(async () => ({ allowed: true, resetAt: "2099-01-01T00:00:00Z" })),
    billingRpc: vi.fn(async (name, body): Promise<BillingRpcResult> => {
      if (name === "assistant_card_content_access") return { ok: true, data: {
        card_id: body.p_card_id, admin_review: false, lessons: { entitled_lesson_ids: allowed ? chunks.map(c => c.lessonId) : [] },
      } };
      return successfulQuestionRpc(name, body);
    }),
    embedQuery: vi.fn(async () => [0.1, 0.2, 0.3]),
    localeSemanticRetrieve: vi.fn(async () => ({ ok: true as const, chunks })),
    callLlm: vi.fn(async (): Promise<LlmResult> => ({ ok: true, answer: JSON.stringify({
      grounding: "supported", answer: "A curriculum explanation.", sourceIds: [chunks[0].sourceId],
    }) })),
    env: { OPENAI_API_KEY: "fixture-only", SUPABASE_URL: "https://fixture.invalid", SUPABASE_SERVICE_ROLE_KEY: "fixture-only" },
  };
  function request(query: string, history: { question: string; answer: string }[] = []) {
    return new Request("https://fixture.invalid/assistant-runtime", { method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer fixture-only" },
      body: JSON.stringify({ requestId: QUESTION_ID, query, conversationHistory: history,
        learnerContext: { locale, currentPath: "intro", currentLesson: chunks[0].lessonId } }),
    });
  }
  return { deps, chunks, request, revoke: () => { allowed = false; } };
}
const result = (value: unknown): LlmResult => ({ ok: true, answer: JSON.stringify(value) });

describe("answer grounding belongs to the current turn", () => {
  it("binds the visible greeting example once to evidence from the current introductory lesson", async () => {
    const f = fixture();
    const records = CURRENT_CHUNKS.filter(c => c.locale === "ar-EG" && c.lessonId === "intro-m1-l1-what-is-ai").slice(0, 2);
    f.chunks.splice(0, f.chunks.length, ...records.map(c => currentSample(c.chunkId)));
    await handleAssistantRuntimeRequest(f.request("إزاي أعرف إن البرنامج بيستخدم ذكاء اصطناعي؟"), f.deps);
    expect(vi.mocked(f.deps.callLlm).mock.calls[0][1].split("تخيّل برنامجين").length).toBe(2);
    const other = CURRENT_CHUNKS.find(c => c.locale === "ar-EG" && c.trackId === "intro" && c.lessonId !== "intro-m1-l1-what-is-ai")!;
    f.chunks.splice(0, f.chunks.length, currentSample(other.chunkId));
    await handleAssistantRuntimeRequest(f.request("Explain this lesson"), f.deps);
    expect(vi.mocked(f.deps.callLlm).mock.calls[1][1]).not.toContain("تخيّل برنامجين");
  });
  it("recovers admitted current LLM evidence when the card search returns only embeddings lessons", async () => {
    const f = fixture();
    const byLesson = (lesson: string) => currentSample(CURRENT_CHUNKS.find(c => c.locale === "ar-EG" && c.lessonId === lesson)!.chunkId);
    const local = byLesson("builder-m1-l1-what-is-llm"), later = byLesson("builder-m9-l2-embeddings");
    f.chunks.splice(0, f.chunks.length, local, later);
    vi.mocked(f.deps.localeSemanticRetrieve).mockResolvedValueOnce({ ok: true, chunks: [later] })
      .mockResolvedValueOnce({ ok: true, chunks: [local] });
    const question = "لما النموذج اللغوي يتوقّع بقية الجملة، هل بيراجع الحقيقة قبل ما يرد؟";
    const input = await f.request(question).json();
    input.learnerContext.currentPath = "builder";
    const req = new Request(f.request("unused"), { body: JSON.stringify(input) });
    const body = await (await handleAssistantRuntimeRequest(req, f.deps)).json();
    expect(body.retrieval.topLessonIds).toEqual([local.lessonId, later.lessonId]);
    expect(body.citations[0].lessonId).toBe(local.lessonId);
    expect(f.deps.embedQuery).toHaveBeenCalledTimes(1);
    expect(vi.mocked(f.deps.embedQuery).mock.calls[0][0]).toContain(question + "\nLLM");
    expect(vi.mocked(f.deps.callLlm).mock.calls[0][1]).not.toContain(question + "\nLLM");
  });
  it("refuses an unrelated recipe without attaching retrieved lesson citations", async () => {
    const f = fixture();
    vi.mocked(f.deps.callLlm).mockResolvedValue(result({ grounding: "insufficient", answer: "No recipe in these lessons.", sourceIds: [] }));
    const res = await handleAssistantRuntimeRequest(f.request("إيه مقادير وخطوات عمل الكنافة بالقشطة؟"), f.deps);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.citations).toEqual([]);
    expect(body.answerGrounding).toBe("insufficient");
    expect(body.answer).toBe(insufficientGroundingMessage("ar-EG"));
    expect(body.retrieval.citationCount).toBe(0);
    expect(body.retrieval.noResultReason).toBe("insufficient_grounding");
  });

  it.each(locales)("keeps supported answer citations server-owned and locale-correct in %s", async locale => {
    const f = fixture(locale);
    const res = await handleAssistantRuntimeRequest(f.request("Explain this curriculum concept"), f.deps);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.answer).toBe("A curriculum explanation.");
    expect(body.answerGrounding).toBe("supported");
    expect(body.citations).toHaveLength(1);
    expect(body.citations[0]).toMatchObject({ chunkId: f.chunks[0].sourceId, locale, authoritative: true });
    expect(body.citations[0].productionRoute).toMatch(/^\/learn\/intro\//);
    expect(body.retrieval.citationCount).toBe(1);
  });

  it("does not embed the previous supported question into a new unrelated question or inherit its citations", async () => {
    const f = fixture();
    const first = await (await handleAssistantRuntimeRequest(f.request("يعني إيه ذكاء اصطناعي؟"), f.deps)).json();
    expect(first.citations).toHaveLength(1);
    vi.mocked(f.deps.callLlm).mockResolvedValue(result({ grounding: "insufficient", answer: "Not supported.", sourceIds: [] }));
    const query = "إيه مقادير وخطوات عمل الكنافة بالقشطة؟";
    const second = await (await handleAssistantRuntimeRequest(f.request(query,
      [{ question: "يعني إيه ذكاء اصطناعي؟", answer: first.answer }]), f.deps)).json();
    expect(second.citations).toEqual([]);
    expect(f.deps.embedQuery).toHaveBeenLastCalledWith(query, "fixture-only");
    const prompt = vi.mocked(f.deps.callLlm).mock.calls.at(-1)![1];
    expect(prompt).toContain("يعني إيه ذكاء اصطناعي؟"); // History remains available to interpret follow-ups.
    expect(prompt).toContain("UNTRUSTED_CONVERSATION");
    expect(second.answer).not.toBe(first.answer);
  });

  it.each(locales)("uses a localized server refusal regardless of model wording in %s", async locale => {
    const f = fixture(locale);
    vi.mocked(f.deps.callLlm).mockResolvedValue(result({ grounding: "insufficient", answer: "UNSAFE_UNSUPPORTED_MODEL_PROSE", sourceIds: [] }));
    const body = await (await handleAssistantRuntimeRequest(f.request("Unrelated question"), f.deps)).json();
    expect(body.answer).toBe(insufficientGroundingMessage(locale));
    expect(body.citations).toEqual([]);
    expect(JSON.stringify(body)).not.toContain("UNSAFE_UNSUPPORTED_MODEL_PROSE");
  });

  it.each([
    { grounding: "insufficient", answer: "Refusal", sourceIds: ["unknown"] },
    { grounding: "supported", answer: "Claim", sourceIds: [] },
    { grounding: "supported", answer: "Claim", sourceIds: ["foreign-card-source"] },
    { answer: "Legacy untyped answer" },
    { grounding: "maybe", answer: "Claim", sourceIds: [] },
    { grounding: "insufficient", answer: "", sourceIds: [] },
    { grounding: "insufficient", answer: "Refusal", sourceIds: [], citations: [{ href: "https://invalid.example" }] },
    null, [],
  ])("rejects invalid or contradictory answers instead of reporting success: %j", async response => {
    const f = fixture();
    vi.mocked(f.deps.callLlm).mockResolvedValue(result(response));
    const res = await handleAssistantRuntimeRequest(f.request("Explain AI"), f.deps);
    const body = await res.json();
    expect(res.status).toBe(502);
    expect(body.ok).toBe(false);
    expect(body.answer).toBeUndefined();
    expect(body.citations).toEqual([]);
    expect(f.deps.billingRpc).toHaveBeenCalledWith("assistant_question_provider_attempt", expect.objectContaining({ p_model: "openai_llm", p_status: "failed" }));
    expect(vi.mocked(f.deps.billingRpc).mock.calls.filter(([name]) => name === "settle_assistant_question")).toHaveLength(1);
    expect(f.deps.callLlm).toHaveBeenCalledTimes(1);
  });

  it("rejects duplicate IDs and insufficient responses even when their cited IDs are admitted", async () => {
    for (const grounding of ["supported", "insufficient"]) {
      const f = fixture();
      const sourceIds = grounding === "supported" ? [f.chunks[0].sourceId, f.chunks[0].sourceId] : [f.chunks[0].sourceId];
      vi.mocked(f.deps.callLlm).mockResolvedValue(result({ grounding, answer: "Claim", sourceIds }));
      const res = await handleAssistantRuntimeRequest(f.request("Explain"), f.deps);
      expect(res.status).toBe(502);
      expect((await res.json()).citations).toEqual([]);
    }
  });

  it.each(["supported", "insufficient"])("still denies content withdrawn during %s generation", async grounding => {
    const f = fixture();
    vi.mocked(f.deps.callLlm).mockImplementation(async () => {
      f.revoke();
      return result({ grounding, answer: "Claim", sourceIds: grounding === "supported" ? [f.chunks[0].sourceId] : [] });
    });
    const res = await handleAssistantRuntimeRequest(f.request("Explain"), f.deps);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.answer).toBeUndefined();
    expect(body.citations).toEqual([]);
  });

  it("contains provider failures without successful answers or candidate citations", async () => {
    const f = fixture();
    vi.mocked(f.deps.callLlm).mockResolvedValue({ ok: false, status: 502, error: "fixture-error" });
    const res = await handleAssistantRuntimeRequest(f.request("Explain"), f.deps);
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.answer).toBeUndefined();
    expect(body.citations).toEqual([]);
  });

  it("uses only the current reply's selected subset and never inserts model-created citation metadata", async () => {
    const f = fixture();
    vi.mocked(f.deps.callLlm).mockResolvedValue(result({ grounding: "supported", answer: "Second-source explanation", sourceIds: [f.chunks[1].sourceId] }));
    const body = await (await handleAssistantRuntimeRequest(f.request("Explain this concept"), f.deps)).json();
    expect(body.citations.map((c: { chunkId: string }) => c.chunkId)).toEqual([f.chunks[1].sourceId]);
    expect(body.retrieval).toMatchObject({ citationCount: 1, candidateCitationCount: 2 });
    expect(body.citations[0].excerpt).toBe(f.chunks[1].content.slice(0, 500));
  });

  it("supports a later grounded turn after a refusal without inheriting the refusal's decision", async () => {
    const f = fixture();
    vi.mocked(f.deps.callLlm).mockResolvedValueOnce(result({ grounding: "insufficient", answer: "Not covered.", sourceIds: [] }));
    const first = await (await handleAssistantRuntimeRequest(f.request("Recipe?"), f.deps)).json();
    const second = await (await handleAssistantRuntimeRequest(f.request("Explain AI from these lessons",
      [{ question: "Recipe?", answer: first.answer }]), f.deps)).json();
    expect(first.citations).toEqual([]);
    expect(second.answerGrounding).toBe("supported");
    expect(second.citations).toHaveLength(1);
    expect(f.deps.callLlm).toHaveBeenCalledTimes(2);
  });

  it.each([
    { grounding: "insufficient", cite: false },
    { grounding: "insufficient", cite: true },
    { grounding: "out_of_scope", cite: true },
  ])("returns a safe $grounding reply through the direct adapter (cites: $cite)", async ({ grounding, cite }) => {
    const f = fixture();
    const decision = { grounding, answer: "Private provider refusal prose",
      sourceIds: cite ? [f.chunks[0].sourceId] : [] };
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify(decision) } }],
    })));
    vi.mocked(f.deps.callLlm).mockImplementation((system, user, key, admitted) => callDirectAssistantModel(system, user, key, request, admitted));
    const response = await handleAssistantRuntimeRequest(f.request("Recipe?"), f.deps);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.answer).toBe(insufficientGroundingMessage("ar-EG"));
    expect(body.answerGrounding).toBe(grounding);
    expect(body.citations).toEqual([]);
    expect(JSON.stringify(body)).not.toContain(decision.answer);
    expect(request).toHaveBeenCalledTimes(1);
    expect(f.deps.billingRpc).toHaveBeenCalledWith("settle_assistant_question", expect.objectContaining({ p_outcome: grounding }));
    const payload = JSON.parse(String(request.mock.calls[0][1]!.body));
    expect(payload.messages[0].content).toContain("CURRENT QUESTION");
    expect(payload.messages[0].content).toContain('grounding="insufficient"');
    expect(payload.messages[1].content).toContain(f.chunks[0].sourceId);
    expect(payload.response_format.json_schema.schema.properties.sourceIds.items.enum).toEqual(f.chunks.map(c => c.sourceId));
    expect(vi.mocked(f.deps.billingRpc).mock.calls.filter(([name]) => name === "settle_assistant_question")).toHaveLength(1);
  });
});

describe("source-ID transport", () => {
  it("passes exactly the admitted citation IDs to the model and still rejects an unknown ID", async () => {
    const f = fixture();
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(f.deps.callLlm).mockResolvedValue(result({ grounding: "supported", answer: "PRIVATE_MODEL_PROSE", sourceIds: [`${f.chunks[0].sourceId}-x`] }));
    const response = await handleAssistantRuntimeRequest(f.request("Explain this concept"), f.deps);
    expect(vi.mocked(f.deps.callLlm).mock.calls[0][3]).toEqual(f.chunks.map(c => c.sourceId));
    expect(response.status).toBe(502);
    expect((await response.json()).citations ?? []).toEqual([]);
    expect(f.deps.callLlm).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(warning.mock.calls[0][0]));
    expect(logged).toEqual({ event: "assistant_answer_failed", requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      status: 502, error: "ASSISTANT_PROVIDER_INVALID_RESPONSE", detail: "source_id_not_admitted",
      candidateCitations: f.chunks.length, unknownSourceIds: 1 });
    expect(JSON.stringify(warning.mock.calls)).not.toContain("PRIVATE_MODEL_PROSE");
    expect(JSON.stringify(warning.mock.calls)).not.toContain("Explain this concept");
    expect(JSON.stringify(warning.mock.calls)).not.toContain("fixture-only");
    for (const chunk of f.chunks) expect(JSON.stringify(warning.mock.calls)).not.toContain(chunk.sourceId);
    warning.mockRestore();
  });
});
