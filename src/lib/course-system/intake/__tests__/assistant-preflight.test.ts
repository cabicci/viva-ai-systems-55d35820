// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({
  rpc: vi.fn(),
  embed: vi.fn(),
  llm: vi.fn(),
  provider: vi.fn(),
  events: [] as string[],
  replay: null as null | { status: number; proof?: unknown },
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: mock.rpc } }));
vi.mock("../index.server", () => ({ courseEmbeddings: mock.embed }));
vi.mock("@/lib/ai-providers.server", () => ({ callAI: mock.llm }));
vi.mock("../../../../../supabase/functions/_shared/assistant-question-contract", () => ({
  questionRpcFailure: () => {
    throw new Error("UNEXPECTED_BILLING_RPC");
  },
}));
vi.mock("../../../../../supabase/functions/assistant-runtime/question-metering", () => ({
  runMeteredQuestion: (
    _identity: unknown,
    _rpc: unknown,
    work: (fingerprint: string) => Promise<unknown>,
    replayAllowed: (response: { status: number; proof?: unknown }) => Promise<boolean>,
  ) => (mock.replay ? replayAllowed(mock.replay) : work("synthetic-fingerprint")),
  recordedQuestionProvider: (
    _rpc: unknown,
    _owner: unknown,
    model: string,
    work: () => Promise<unknown>,
  ) => {
    mock.events.push("provider:" + model);
    mock.provider(model);
    return work();
  },
}));
import { askCurriculum } from "../assistant.server";
import { curriculumChunks } from "../corpus";
import { intakeCanonical } from "../package";
import { sha256 } from "@/lib/card-assistant/corpus";
const identity = {
  area: "kids",
  course: "synthetic-course",
  lesson: "synthetic-lesson",
  locale: "en",
  userId: "00000000-0000-4000-8000-000000000001",
  childId: "00000000-0000-4000-8000-000000000002",
  requestId: "00000000-0000-4000-8000-000000000003",
  query: "Synthetic learner question",
  history: [],
};
const lesson = {
  id: identity.lesson,
  title: "Synthetic teaching lesson",
  sections: [
    {
      id: "synthetic-explanation",
      kind: "explanation",
      title: "Synthetic explanation",
      paragraphs: ["A synthetic teaching passage"],
      required: true,
    },
  ],
  assets: [],
};
const admitted = { version: "synthetic-v1", source: lesson };
const ok = (data: unknown) => ({ data, error: null });
async function retrievalChunk(source = lesson) {
  const [chunk] = await curriculumChunks(source);
  return {
    ...chunk,
    lesson: source.id,
    title: source.title,
    sourceSha: await sha256(intakeCanonical(source)),
  };
}
const invoke = (value: unknown = identity) =>
  askCurriculum(value as Parameters<typeof askCurriculum>[0]);
beforeEach(() => {
  vi.resetAllMocks();
  mock.events.length = 0;
  mock.replay = null;
  mock.rpc.mockImplementation(async () => {
    mock.events.push("source");
    return ok(admitted);
  });
  mock.embed.mockImplementation(async () => {
    mock.events.push("embed");
    throw new Error("STOP_AT_SYNTHETIC_EMBEDDING");
  });
  mock.llm.mockImplementation(async () => {
    throw new Error("UNEXPECTED_LLM");
  });
});
describe("M08 protected source preflight", () => {
  it("keeps the authorized sizing rule with its worked tailoring example", async () => {
    const source = { ...lesson, id: "TC-TAILOR-L02", sections: [
      { ...lesson.sections[0], id: "worked", paragraphs: ["A 104 cm finished hip measures 26 cm at a quarter."] },
      { ...lesson.sections[0], id: "method", paragraphs: ["Add seam allowance outside the stitching line."] },
    ] };
    const doc = { ...admitted, source };
    const chunk = await retrievalChunk(source);
    mock.rpc.mockResolvedValueOnce(ok(doc))
      .mockResolvedValueOnce(ok({ version: doc.version, chunks: [chunk] }))
      .mockResolvedValue(ok(doc));
    mock.embed.mockResolvedValue([[0, 1]]);
    mock.llm.mockResolvedValue({ content: JSON.stringify({ grounding: "supported", answer: "Reviewed", sourceIds: ["S2"] }) });
    await invoke({ ...identity, area: "technical", course: "TC-TAILOR", lesson: source.id });
    const sources = JSON.parse(mock.llm.mock.calls[0][0].messages[1].content).sources;
    expect(sources).toHaveLength(2);
    expect(sources[1].text).toContain("outside the stitching line");
  });
  it("rejects an existing source-access refusal before any provider invocation", async () => {
    mock.rpc.mockResolvedValue({ data: null, error: { message: "ASSISTANT_ACCESS_DENIED" } });
    await expect(invoke()).rejects.toThrow("CURRICULUM_SOURCE_UNAVAILABLE");
    expect(mock.rpc).toHaveBeenCalledOnce();
    expect(mock.provider).not.toHaveBeenCalled();
    expect(mock.embed).not.toHaveBeenCalled();
    expect(mock.llm).not.toHaveBeenCalled();
  });
  it.each([
    null,
    {},
    { version: "synthetic-v1" },
    { version: null, source: lesson },
    { version: "", source: lesson },
    { version: "synthetic-v1", source: {} },
    { version: "synthetic-v1", source: { ...lesson, id: "other-lesson" } },
  ])("rejects a missing protected document or version before external work: %j", async (data) => {
    mock.rpc.mockResolvedValue({ data, error: null });
    await expect(invoke()).rejects.toThrow("CURRICULUM_SOURCE_UNAVAILABLE");
    expect(mock.provider).not.toHaveBeenCalled();
    expect(mock.embed).not.toHaveBeenCalled();
    expect(mock.llm).not.toHaveBeenCalled();
  });
  it("does not query or embed when lesson identity is absent", async () => {
    await expect(invoke({ ...identity, lesson: null })).rejects.toThrow(
      "CURRICULUM_SOURCE_UNAVAILABLE",
    );
    expect(mock.rpc).not.toHaveBeenCalled();
    expect(mock.provider).not.toHaveBeenCalled();
    expect(mock.embed).not.toHaveBeenCalled();
  });
  it("preserves a permitted source path and binds the existing lookup identity before embedding", async () => {
    await expect(invoke()).rejects.toThrow("STOP_AT_SYNTHETIC_EMBEDDING");
    expect(mock.events).toEqual(["source", "provider:openai_embedding", "embed"]);
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith("curriculum_assistant_source", {
      p_user: identity.userId,
      p_area: identity.area,
      p_course: identity.course,
      p_locale: identity.locale,
      p_child: identity.childId,
      p_lesson: identity.lesson,
    });
    expect(mock.embed).toHaveBeenCalledExactlyOnceWith([identity.query]);
    expect(mock.llm).not.toHaveBeenCalled();
  });
  it("retains the later source refusal after permitted embedding without starting answer generation", async () => {
    mock.rpc
      .mockResolvedValueOnce(ok(admitted))
      .mockResolvedValueOnce({ data: null, error: { message: "ASSISTANT_ACCESS_DENIED" } });
    mock.embed.mockResolvedValue([[0, 1]]);
    await expect(invoke()).rejects.toThrow("CURRICULUM_SOURCE_UNAVAILABLE");
    expect(mock.rpc).toHaveBeenCalledTimes(2);
    expect(mock.provider).toHaveBeenCalledExactlyOnceWith("openai_embedding");
    expect(mock.embed).toHaveBeenCalledOnce();
    expect(mock.llm).not.toHaveBeenCalled();
  });
});

describe("same-version source proof", () => {
  const decisionQuestion = "في درس حدّث القرار بعد وصول دليل جديد، إيه الأرقام بعد تأكيد ساعتين دخول وموافقة صاحبي الطلبين؟ احسب تكلفة الإضافي والحمل المنقول.";
  const measurementQuestion = "في درس النموذج الورقي l22، القراءات ٥٣ و٥١ و٥٢. أنهي فيهم المحددة؟ اشرح الحكم بالمقاسات أو المعايير المذكورة في الدرس وحدوده.";
  it.each([decisionQuestion, "لو الدخول اتأكد لـ٣ ساعات وسعر الساعة ١٦٠ جنيه، احسب تكلفة الإضافي والحمل المنقول للطلبين."])(
    "grounds the overtime rate, updated hours and transferred workload independently: %s", async query => {
      const documents = [
        ["AC-MGT-DEC-L39", "دخول مسائي مؤكد — ساعتان. عملاء وافقوا — طلبان. السعة لاحقًا — 4 ساعات."],
        ["AC-MGT-DEC-L37", "إضافي مبدئي حتى 6 ساعات. السعر 140 جنيه للساعة. الميزانية 840 جنيه."],
        ["AC-MGT-DEC-L36", "كل طلب قياسي يحتاج ساعتين."],
      ].map(([id, paragraph]) => ({ ...lesson, id, sections: [
        { ...lesson.sections[0], id: "example", paragraphs: [paragraph] },
      ] }));
      const original = await retrievalChunk(documents[1]);
      mock.rpc.mockImplementation(async (_name, args) => args.p_embedding
        ? ok({ version: admitted.version, chunks: [original] })
        : ok({ version: admitted.version, source: documents.find(d => d.id === args.p_lesson) }));
      mock.embed.mockResolvedValue([[0, 1]]);
      mock.llm.mockResolvedValue({ content: JSON.stringify({ grounding: "supported", answer: "Reviewed", sourceIds: ["S1","S2","S3"] }) });
      const result = await invoke({ ...identity, area: "academic", course: "AC-MGT-DEC", lesson: documents[0].id, locale: "ar-EG", query });
      const messages = mock.llm.mock.calls[0][0].messages;
      expect(messages[0].content).toContain("replace the preliminary overtime offer");
      expect(messages[0].content).toContain("approved standard orders × hours per standard order");
      expect(JSON.parse(messages[1].content)).toMatchObject({
        question: query, sources: documents.map(doc => ({ lesson: doc.id, text: expect.stringContaining(doc.sections[0].paragraphs[0]) })),
      });
      expect(result).toMatchObject({ status: 200, body: { citations: documents.map(doc => ({ stepId: doc.id })) } });
    },
  );
  it.each([measurementQuestion, "القراءات ٤٩ و٥٤ و٥٢ مم. أنهي فيهم المحددة؟"])(
    "keeps the learner's opening readings separate from a conflicting worked example: %s", async query => {
      const source = { ...lesson, id: "l22", sections: [
        { ...lesson.sections[0], paragraphs: ["استخدم أصغر قراءة. في المثال ٥٢ و٥١ و٥٠ مم."] },
      ] };
      const chunk = await retrievalChunk(source);
      mock.rpc.mockImplementation(async (_name, args) => args.p_embedding
        ? ok({ version: admitted.version, chunks: [chunk] }) : ok({ version: admitted.version, source }));
      mock.embed.mockResolvedValue([[0, 1]]);
      mock.llm.mockResolvedValue({ content: JSON.stringify({ grounding: "supported", answer: "Reviewed", sourceIds: ["S1"] }) });
      const earlier = { question: "أقيس الفتحة إزاي؟", answer: "قيس في أكثر من موضع." };
      await invoke({ ...identity, area: "ai", course: "physical-prototype", lesson: "l22", locale: "ar-EG",
        query, history: [earlier, { question: query, answer: "٥٠ مم" }] });
      const messages = mock.llm.mock.calls[0][0].messages;
      expect(messages[0].content).toContain("minimum belongs to that list");
      expect(JSON.parse(messages[1].content)).toMatchObject({ question: query, history: [earlier], sources: [{ text: chunk.content }] });
    },
  );
  it.each(["denied", "changed-version"])(
    "does not generate from an adjacent decision card that is %s", async failure => {
      const source = { ...lesson, id: "AC-MGT-DEC-L39", sections: [
        { ...lesson.sections[0], id: "example", paragraphs: ["دخول مؤكد ساعتان، وموافقة على نقل طلبين."] },
      ] };
      const chunk = await retrievalChunk(source);
      mock.rpc.mockImplementation(async (_name, args) => {
        if (args.p_embedding) return ok({ version: admitted.version, chunks: [chunk] });
        if (args.p_lesson === "AC-MGT-DEC-L37") {
          return failure === "denied"
            ? { data: null, error: { message: "ASSISTANT_ACCESS_DENIED" } }
            : ok({ version: "changed-v2", source: { ...source, id: args.p_lesson } });
        }
        return ok({ version: admitted.version, source });
      });
      mock.embed.mockResolvedValue([[0, 1]]);
      await expect(invoke({ ...identity, area: "academic", course: "AC-MGT-DEC",
        lesson: source.id, locale: "ar-EG", query: decisionQuestion })).rejects.toThrow(
        failure === "denied" ? "CURRICULUM_SOURCE_UNAVAILABLE" : "CURRICULUM_SOURCE_CHANGED",
      );
      expect(mock.llm).not.toHaveBeenCalled();
      expect(mock.provider).toHaveBeenCalledExactlyOnceWith("openai_embedding");
      for (const [, args] of mock.rpc.mock.calls) {
        expect(args).toMatchObject({ p_user: identity.userId, p_area: "academic",
          p_course: "AC-MGT-DEC", p_locale: "ar-EG", p_child: identity.childId });
      }
    },
  );
  it.each([
    ["AC-MGT-DEC", "AC-MGT-DEC-L39", "en"],
    ["AC-MGT-DEC", "AC-MGT-DEC-L38", "ar-EG"],
    ["another-course", "AC-MGT-DEC-L39", "ar-EG"],
  ])("does not add decision cards outside the affected course, lesson and locale: %s/%s/%s", async (course, id, locale) => {
    const source = { ...lesson, id };
    const chunk = await retrievalChunk(source);
    mock.rpc.mockImplementation(async (_name, args) => args.p_embedding
      ? ok({ version: admitted.version, chunks: [chunk] }) : ok({ version: admitted.version, source }));
    mock.embed.mockResolvedValue([[0, 1]]);
    mock.llm.mockResolvedValue({ content: JSON.stringify({ grounding: "supported", answer: "Reviewed", sourceIds: ["S1"] }) });
    await invoke({ ...identity, area: "academic", course, lesson: id, locale, query: decisionQuestion });
    expect(mock.llm.mock.calls[0][0].messages[0].content).not.toContain("replace the preliminary overtime offer");
    expect(mock.rpc.mock.calls.every(([, args]) => args.p_lesson === id)).toBe(true);
  });
  it("does not generate an answer after the active version changes during embedding", async () => {
    mock.rpc.mockResolvedValueOnce(ok(admitted)).mockResolvedValueOnce(
      ok({
        version: "synthetic-v2",
        chunks: [await retrievalChunk()],
      }),
    );
    mock.embed.mockResolvedValue([[0, 1]]);
    await expect(invoke()).rejects.toThrow("CURRICULUM_SOURCE_CHANGED");
    expect(mock.llm).not.toHaveBeenCalled();
    expect(mock.provider).toHaveBeenCalledExactlyOnceWith("openai_embedding");
  });

  it.each(["sourceSha", "title"] as const)(
    "rejects a mismatched %s before generation",
    async (field) => {
      const chunk = await retrievalChunk();
      const changed = field === "sourceSha" ? "f".repeat(64) : "Unverified title";
      mock.rpc.mockResolvedValueOnce(ok(admitted)).mockResolvedValueOnce(
        ok({
          version: admitted.version,
          chunks: [{ ...chunk, [field]: changed }],
        }),
      );
      mock.embed.mockResolvedValue([[0, 1]]);
      await expect(invoke()).rejects.toThrow("CURRICULUM_SOURCE_CHANGED");
      expect(mock.llm).not.toHaveBeenCalled();
    },
  );

  it("returns only the matching admitted source as a citation", async () => {
    const chunk = await retrievalChunk();
    mock.rpc
      .mockResolvedValueOnce(ok(admitted))
      .mockResolvedValueOnce(
        ok({
          version: admitted.version,
          chunks: [chunk],
        }),
      )
      .mockResolvedValue(ok(admitted));
    mock.embed.mockResolvedValue([[0, 1]]);
    mock.llm.mockResolvedValue({
      content: JSON.stringify({
        grounding: "supported",
        answer: "Synthetic answer",
        sourceIds: ["S1"],
      }),
    });
    expect(await invoke()).toMatchObject({
      status: 200,
      body: {
        answer: "Synthetic answer",
        citations: [{ label: lesson.title, stepId: lesson.id, sourceId: chunk.id }],
      },
      proof: [{ sourceSha: chunk.sourceSha, version: admitted.version }],
    });
    expect(mock.rpc).toHaveBeenCalledTimes(4);
  });

  it.each([
    ["academic", "AC-MGT-COST"],
    ["technical", "TE-HVAC"],
  ])("rechecks a repeated %s question in %s from source and retains distinct context", async (area, course) => {
    const chunk = await retrievalChunk();
    mock.rpc.mockResolvedValueOnce(ok(admitted))
      .mockResolvedValueOnce(ok({ version: admitted.version, chunks: [chunk] }))
      .mockResolvedValue(ok(admitted));
    mock.embed.mockResolvedValue([[0, 1]]);
    mock.llm.mockResolvedValue({
      content: JSON.stringify({ grounding: "supported", answer: "Current answer", sourceIds: ["S1"] }),
    });
    const earlier = { question: "Which booking?", answer: "The booking in the current lesson." };
    const repeated = { question: identity.query, answer: "An earlier incorrect answer" };
    await invoke({ ...identity, area, course, history: [earlier, repeated] });
    const request = mock.llm.mock.calls[0][0];
    const evidence = JSON.parse(request.messages[1].content);
    expect(evidence.history).toEqual([earlier]);
    expect(evidence.sources[0].text).toBe(chunk.content);
    expect(evidence.question).toBe(identity.query);
    if (course === "TE-HVAC") {
      expect(request.messages[0].content).toContain("A past answer cannot establish a diagnostic signature");
      expect(request.messages[0].content).toContain("sensible, latent and total margins separately");
    }
  });

  it.each(["ar-EG", "ar-MSA"])("keeps missing-input advice scoped to the affected electrical lesson and locale (%s)", async locale => {
    const source = { ...lesson, id: "TE-ELEC-L04" };
    const doc = { ...admitted, source };
    const chunk = await retrievalChunk(source);
    mock.rpc.mockResolvedValueOnce(ok(doc))
      .mockResolvedValueOnce(ok({ version: doc.version, chunks: [chunk] }))
      .mockResolvedValue(ok(doc));
    mock.embed.mockResolvedValue([[0, 1]]);
    mock.llm.mockResolvedValue({ content: JSON.stringify({ grounding: "supported", answer: "Reviewed", sourceIds: ["S1"] }) });
    const repeated = { question: identity.query, answer: "Leave it blank." };
    await invoke({ ...identity, area: "technical", course: "TE-ELEC", lesson: source.id, locale, history: [repeated] });
    const messages = mock.llm.mock.calls[0][0].messages;
    expect(messages[0].content.includes("explicit pending status")).toBe(locale === "ar-EG");
    expect(JSON.parse(messages[1].content).history).toEqual(locale === "ar-EG" ? [] : [repeated]);
  });

  it("retains the earlier HVAC scenario when the learner changes the latent load", async () => {
    const chunk = await retrievalChunk();
    mock.rpc.mockResolvedValueOnce(ok(admitted))
      .mockResolvedValueOnce(ok({ version: admitted.version, chunks: [chunk] }))
      .mockResolvedValue(ok(admitted));
    mock.embed.mockResolvedValue([[0, 1]]);
    mock.llm.mockResolvedValue({
      content: JSON.stringify({ grounding: "supported", answer: "Updated selection", sourceIds: ["S1"] }),
    });
    const original = { question: "Which unit covers the original loads?", answer: "Unit B." };
    const followUp = "What if the latent load rises to 1.00 kW?";
    await invoke({ ...identity, area: "technical", course: "TE-HVAC", query: followUp, history: [original] });
    const payload = JSON.parse(mock.llm.mock.calls[0][0].messages[1].content);
    expect(payload.history).toEqual([original]);
    expect(payload.question).toBe(followUp);
    expect(payload.sources[0].text).toBe(chunk.content);
  });

  it("keeps fixed demand probabilities separate from weak-state contributions for strategy", async () => {
    mock.rpc.mockResolvedValueOnce(ok(admitted))
      .mockResolvedValueOnce(ok({ version: admitted.version, chunks: [await retrievalChunk()] }))
      .mockResolvedValue(ok(admitted));
    mock.embed.mockResolvedValue([[0, 1]]);
    mock.llm.mockResolvedValue({
      content: JSON.stringify({ grounding: "supported", answer: "Case comparison", sourceIds: ["S1"] }),
    });
    await invoke({ ...identity, area: "academic", course: "AC-MGT-STRAT", locale: "ar-Gulf" });
    const request = mock.llm.mock.calls[0][0];
    expect(request.messages[0].content).toContain("keep those probabilities fixed");
    expect(request.messages[0].content).toContain("weak-state values for each option");
  });

  it("distinguishes customer demand from ordering and releasing backup stock", async () => {
    mock.rpc.mockResolvedValueOnce(ok(admitted))
      .mockResolvedValueOnce(ok({ version: admitted.version, chunks: [await retrievalChunk()] }))
      .mockResolvedValue(ok(admitted));
    mock.embed.mockResolvedValue([[0, 1]]);
    mock.llm.mockResolvedValue({
      content: JSON.stringify({ grounding: "supported", answer: "Case comparison", sourceIds: ["S1"] }),
    });
    await invoke({ ...identity, area: "academic", course: "AC-MGT-CONT", locale: "ar-MSA" });
    const request = mock.llm.mock.calls[0][0];
    expect(request.messages[0].content).toContain("placing that purchase order");
    expect(request.messages[0].content).toContain("inspection or release required before dispatch");
  });

  it("limits a board cash conclusion to the dates evidenced by the cash flows", async () => {
    mock.rpc.mockResolvedValueOnce(ok(admitted))
      .mockResolvedValueOnce(ok({ version: admitted.version, chunks: [await retrievalChunk()] }))
      .mockResolvedValue(ok(admitted));
    mock.embed.mockResolvedValue([[0, 1]]);
    mock.llm.mockResolvedValue({
      content: JSON.stringify({ grounding: "supported", answer: "Case comparison", sourceIds: ["S1"] }),
    });
    await invoke({ ...identity, area: "academic", course: "AC-MGT-BOARD", locale: "ar-EG" });
    const request = mock.llm.mock.calls[0][0];
    expect(request.messages[0].content).toContain("positive closing cushion alone cannot guarantee");
    expect(request.messages[0].content).toContain("each relevant balance with the reserve on the same date");
  });

  it("does not return a generated answer if the course changes during generation", async () => {
    mock.rpc
      .mockResolvedValueOnce(ok(admitted))
      .mockResolvedValueOnce(
        ok({
          version: admitted.version,
          chunks: [await retrievalChunk()],
        }),
      )
      .mockResolvedValueOnce(ok(admitted))
      .mockResolvedValueOnce(
        ok({
          ...admitted,
          version: "synthetic-v2",
        }),
      );
    mock.embed.mockResolvedValue([[0, 1]]);
    mock.llm.mockResolvedValue({
      content: JSON.stringify({
        grounding: "supported",
        answer: "Synthetic answer",
        sourceIds: ["S1"],
      }),
    });
    await expect(invoke()).rejects.toThrow("CURRICULUM_GROUNDING_INVALID");
    expect(mock.llm).toHaveBeenCalledOnce();
  });
});

it("does not replay an answer after its indexed source is replaced", async () => {
  const chunk = await retrievalChunk();
  mock.replay = { status: 200, proof: [{ ...chunk, version: admitted.version }] };
  expect(await invoke()).toBe(true);
  mock.rpc.mockResolvedValueOnce(ok({ ...admitted, version: "synthetic-v2" }));
  expect(await invoke()).toBe(false);
  expect(mock.provider).not.toHaveBeenCalled();
});

it("requires current lesson authorization for a stored out-of-scope response", async () => {
  mock.replay = { status: 422 };
  mock.rpc.mockResolvedValueOnce(ok({ version: admitted.version, source: null }));
  await expect(invoke()).rejects.toThrow("CURRICULUM_SOURCE_UNAVAILABLE");
  expect(mock.provider).not.toHaveBeenCalled();
});
