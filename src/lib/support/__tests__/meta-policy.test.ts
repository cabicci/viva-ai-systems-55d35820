import { describe, it, expect, vi } from "vitest";
import { answerQuestion } from "../answer.server";
import { memoryContextStore } from "../context";
import { processMetaWork } from "../meta.server";
import type { SupportProvider } from "../config";

const channels = [
  "meta_messenger",
  "meta_instagram_dm",
  "meta_page_comment",
  "meta_instagram_comment",
] as const;
async function run(
  provider: SupportProvider,
  q: string,
  active = true,
  context = memoryContextStore(),
) {
  const fetchImpl = vi.fn();
  const send = vi.fn(async () => "sent" as const);
  const family = provider.includes("instagram") ? "instagram" : "messenger";
  const isComment = provider.endsWith("comment");
  await processMetaWork(
    [
      {
        kind: "reply",
        provider,
        family,
        senderId: "tester",
        target: isComment ? "comment" : "tester",
        text: q,
        key: "test",
      },
    ],
    {
      appSecret: "local",
      send,
      requireBrand: true,
      store: { claim: async () => "process", mark: async () => true, handoff: async () => {} },
      answer: (text, publicComment, thread) =>
        answerQuestion(
          text,
          { publicComment, thread, meta: true },
          {
            context,
            openaiKey: "unused",
            fetchImpl,
            catalogue: async () => [],
            freeAccess: async () =>
              active ? { kind: "active", endsAt: "2030-02-03" } : { kind: "unknown" },
          },
        ),
    },
  );
  expect(fetchImpl).not.toHaveBeenCalled();
  const calls = send.mock.calls as unknown as string[][];
  if (calls.length) {
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe(provider);
    expect(calls[0][1]).toBe(isComment ? "comment" : "tester");
    expect(calls[0][2].length).toBeLessThanOrEqual(990);
  }
  return calls[0]?.[2] ?? "";
}
describe.each(channels)("%s", (provider) => {
  it.each([
    "Explain AI",
    "Solve my assignment",
    "What is machine learning?",
    "Write a prompt for me",
    "Summarise the lesson",
    "اشرحلي الدرس",
    "حل الواجب",
    "اكتبلي برومبت",
    "ممكن مثال على محتوى الدرس؟",
    "اعمل لي باوربوينت",
  ])("keeps teaching inside the lesson for %s", async (q) => {
    const text = await run(provider, q);
    expect(text).toMatch(/lesson assistant|المساعد الذكي/);
    expect(text).not.toMatch(/signup|2030|bonus/);
  });
  it.each(["Hi", "السلام عليكم", "How do I register?", "التقديم ازاي؟"])(
    "includes complete offer for %s",
    async (q) => {
      const text = await run(provider, q);
      expect(text).toContain("https://masaarat.ai/signup");
      expect(text).toMatch(/after general free access ends|بعد انتهاء الفترة المجانية العامة/);
      expect(text).toMatch(/private message|الخاص فقط/);
      expect(text).not.toContain("2030");
    },
  );
  it("blocks offers when state is unknown", async () =>
    expect(await run(provider, "Hello", false)).not.toContain("extra month"));
  it("answers only registration in a mixed question", async () => {
    const reply = await run(provider, "How do I register and solve my quiz?");
    expect(reply).toContain("create your account");
    expect(reply).toContain("lesson assistant");
  });
  it("declines unrelated questions", async () =>
    expect(await run(provider, "What time is it in Rome?")).toContain("outside the scope"));
  it("ignores reactions", async () => expect(await run(provider, "❤️")).toBe(""));
  it("does not echo personal information", async () =>
    expect(await run(provider, "My email is person@example.com")).not.toContain("@"));
  it("does not repeat a greeting", async () => {
    const ctx = memoryContextStore();
    await run(provider, "Hi", true, ctx);
    expect(await run(provider, "Hi", true, ctx)).toBe("");
  });
});

describe.each(channels)("track links on %s", (provider) => {
  it.each([
    ["Where can I see the AI course roadmap before I sign up?", "/curriculum"],
    ["Where can I find the Masaarat Kids page?", "/kids"],
    ["Where can I explore Technical Education on Masaarat?", "/technical"],
    ["Where can I find the Masaarat Academic track?", "/academic"],
    ["فين خريطة كورسات الذكاء الاصطناعي؟", "/curriculum"],
    ["فين مسارات كيدز؟", "/kids"],
    ["فين التعليم الفني؟", "/technical"],
    ["فين مسارات أكاديمي؟", "/academic"],
  ])("routes %s", async (q, path) => {
    const text = await run(provider, q);
    expect(text).toContain("https://masaarat.ai" + path);
    expect(text).toContain("https://masaarat.ai/signup");
    expect(text).toMatch(/after general free access ends|بعد انتهاء الفترة المجانية العامة/);
    expect(text).not.toMatch(/2030|contact|February|فبراير/);
  });
});

it("keeps all track links and uses real line breaks in a greeting", async () => {
  for (const greeting of ["Hi", "السلام عليكم"]) {
    const text = await run("meta_messenger", greeting);
    for (const path of ["curriculum", "kids", "technical", "academic", "signup"])
      expect(text).toContain("https://masaarat.ai/" + path);
    expect(text).not.toContain("\\n");
  }
});
it("rejects unknown senders before delivery", async () => {
  const { pilotDelivery } = await import("../reconcile.server");
  for (const provider of channels) {
    expect(
      await pilotDelivery({
        kind: "reply",
        family: provider.includes("instagram") ? "instagram" : "messenger",
        senderId: "unapproved",
        provider,
        text: "Hi",
        target: "c",
        key: "key",
      }),
    ).toBe(false);
  }
});
