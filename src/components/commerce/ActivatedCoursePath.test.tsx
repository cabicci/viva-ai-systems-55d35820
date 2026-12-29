import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import {
  ActivatedCoursePath,
  PATH_NAME_MAX_LENGTH,
  type ActivatedCoursePathData,
} from "./ActivatedCoursePath";

const words = {
  "ar-EG": {
    defaultName: "مساري الخاص",
    courses: "مناهج المسار",
    open: "افتح",
    rename: "غيّر الاسم",
    nameLabel: "اسم المسار",
    hint: "الاسم للتمييز بس، ومش بيغيّر أي حاجة في المناهج المتاحة ليك.",
    save: "احفظ الاسم",
    cancel: "إلغاء",
    saving: "بنحفظ الاسم.",
    saved: "الاسم اتحفظ.",
    failed: "الاسم ما اتحفظش. الاسم الظاهر هو آخر اسم محفوظ، وتقدر تحاول تاني.",
    needName: "اكتب اسم جديد علشان تحفظه.",
  },
  "ar-MSA": {
    defaultName: "مساري الخاص",
    courses: "مناهج المسار",
    open: "افتح",
    rename: "غيّر الاسم",
    nameLabel: "اسم المسار",
    hint: "الاسم للتمييز فقط، ولا يغيّر شيئًا في المناهج المتاحة لك.",
    save: "احفظ الاسم",
    cancel: "إلغاء",
    saving: "جارٍ حفظ الاسم.",
    saved: "تم حفظ الاسم.",
    failed: "لم يُحفظ الاسم. الاسم الظاهر هو آخر اسم محفوظ، ويمكنك المحاولة مرة أخرى.",
    needName: "اكتب اسمًا جديدًا لتحفظه.",
  },
  "ar-Gulf": {
    defaultName: "مساري الخاص",
    courses: "مناهج المسار",
    open: "افتح",
    rename: "غيّر الاسم",
    nameLabel: "اسم المسار",
    hint: "الاسم للتمييز بس، وما يغيّر شي في المناهج المتاحة لك.",
    save: "احفظ الاسم",
    cancel: "إلغاء",
    saving: "نحفظ الاسم.",
    saved: "الاسم انحفظ.",
    failed: "الاسم ما انحفظ. الاسم الظاهر هو آخر اسم محفوظ، وتقدر تحاول مرة ثانية.",
    needName: "اكتب اسم جديد عشان تحفظه.",
  },
  en: {
    defaultName: "My own path",
    courses: "Curricula in this path",
    open: "Open",
    rename: "Rename",
    nameLabel: "Path name",
    hint: "The name is only a label and changes nothing in the curricula open to you.",
    save: "Save the name",
    cancel: "Cancel",
    saving: "Saving the name.",
    saved: "The name was saved.",
    failed: "The name was not saved. The name shown is the last saved one, and you can try again.",
    needName: "Type a new name to save it.",
  },
} as const;

// Invented names and labels; nothing here is a real learner, curriculum or reference.
const base: ActivatedCoursePathData = {
  reference: "p-1",
  contextKey: "ctx-a",
  beneficiaryReference: "b-1",
  status: "active",
  canView: true,
  canRename: true,
  courses: [
    { reference: "k-1", name: "Course A" },
    { reference: "k-2", name: "Course B" },
  ],
};
type Setup = {
  locale?: SupportedLocale;
  contextKey?: string;
  beneficiaryReference?: string;
  path?: unknown;
};
type Save = (pathReference: string, name: string) => Promise<{ ok: boolean }>;

function show(setup: Setup = {}) {
  const onOpenCourse = vi.fn<(reference: string) => void>();
  const onSaveName = vi.fn<Save>(async () => ({ ok: true }));
  const page = (now: Setup) => (
    <LocaleProvider effectiveLocale={now.locale ?? "en"}>
      <ActivatedCoursePath
        contextKey={now.contextKey ?? "ctx-a"}
        beneficiaryReference={now.beneficiaryReference ?? "b-1"}
        path={("path" in now ? now.path : base) as ActivatedCoursePathData}
        onOpenCourse={onOpenCourse}
        onSaveName={onSaveName}
      />
    </LocaleProvider>
  );
  const view = render(page(setup));
  return {
    onOpenCourse,
    onSaveName,
    container: view.container,
    again: (next: Setup) => view.rerender(page({ ...setup, ...next })),
  };
}
function hold(spy: ReturnType<typeof vi.fn<Save>>) {
  let settle: (result: { ok: boolean }) => void = () => {};
  let fail: (reason: Error) => void = () => {};
  spy.mockImplementationOnce(
    () =>
      new Promise((resolve, reject) => {
        settle = resolve;
        fail = reject;
      }),
  );
  return {
    answer: (result: unknown) => act(async () => settle(result as { ok: boolean })),
    reject: () => act(async () => fail(new Error("lost"))),
  };
}
const title = () => screen.getByRole("heading", { level: 2 });
const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};
const field = (locale: SupportedLocale = "en") =>
  screen.getByRole("textbox", { name: words[locale].nameLabel });
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const rename = async (value: string) => {
  await press(words.en.rename);
  type(value);
  await press(words.en.save);
};

afterEach(cleanup);

describe("ActivatedCoursePath", () => {
  it.each(SUPPORTED_LOCALES)("shows the path and a way into each curriculum in %s", (locale) => {
    const text = words[locale];
    const { onOpenCourse, onSaveName, container } = show({ locale });
    const region = screen.getByRole("region", { name: text.defaultName });
    expect(region).toHaveAttribute("dir", LOCALE_META[locale].dir);
    const rows = within(screen.getByRole("list", { name: text.courses })).getAllByRole("listitem");
    expect(rows.map((row) => row.querySelector("bdi")?.textContent)).toEqual([
      "Course A",
      "Course B",
    ]);
    fireEvent.click(screen.getByRole("button", { name: `${text.open} Course B` }));
    expect(onOpenCourse).toHaveBeenCalledTimes(1);
    expect(onOpenCourse.mock.calls[0]).toEqual(["k-2"]);
    fireEvent.click(screen.getByRole("button", { name: `${text.open} Course A` }));
    expect(onOpenCourse).toHaveBeenLastCalledWith("k-1");
    expect(onSaveName).not.toHaveBeenCalled();
    // References are never shown, and nothing here is a link, a price or a payment.
    expect(container.innerHTML).not.toMatch(/p-1|k-1|k-2|b-1|ctx-a/);
    expect(container.querySelector("a, img, svg")).toBeNull();
    expect(container.textContent).not.toMatch(/\d/);
  });

  it("shows the name the server holds, or the default when there is none", () => {
    const { again } = show({ path: { ...base, savedName: "  Saved name " } });
    expect(title()).toHaveTextContent("Saved name");
    again({ path: { ...base, savedName: "   " } });
    expect(title()).toHaveTextContent(words.en.defaultName);
    again({ path: { ...base, savedName: "x".repeat(PATH_NAME_MAX_LENGTH + 5) } });
    expect(title().textContent).toHaveLength(PATH_NAME_MAX_LENGTH);
  });

  it.each([
    ["no path", null],
    ["a path that is not activated", { ...base, status: "pending" }],
    ["a path without a status", { ...base, status: undefined }],
    ["a path the viewer may not see", { ...base, canView: false }],
    ["a path with an unclear viewing right", { ...base, canView: "yes" }],
    ["a path without a reference", { ...base, reference: " " }],
    ["a path read for another context", { ...base, contextKey: "ctx-b" }],
    ["a path read for another beneficiary", { ...base, beneficiaryReference: "b-2" }],
    ["one curriculum only", { ...base, courses: [base.courses[0]] }],
    ["the same curriculum twice", { ...base, courses: [base.courses[0], base.courses[0]] }],
    ["a curriculum without a name", { ...base, courses: [base.courses[0], { reference: "k-2" }] }],
    ["a curriculum without a reference", { ...base, courses: [base.courses[0], { name: "B" }] }],
    ["curricula that are not a list", { ...base, courses: "Course A" }],
    ["an empty entry", { ...base, courses: [base.courses[0], null, base.courses[1]] }],
  ])("shows nothing at all with %s", (_, path) => {
    const { container } = show({ path });
    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    ["the context on screen is missing", { contextKey: "" }],
    ["the beneficiary on screen is missing", { beneficiaryReference: " " }],
  ])("shows nothing when %s", (_, setup) => {
    const { container } = show(setup);
    expect(container).toBeEmptyDOMElement();
  });

  it("offers renaming only when the server allows it", () => {
    const { again } = show({ path: { ...base, canRename: false } });
    expect(screen.queryByRole("button", { name: words.en.rename })).toBeNull();
    again({ path: { ...base, canRename: undefined } });
    expect(screen.queryByRole("button", { name: words.en.rename })).toBeNull();
    again({ path: { ...base, canRename: "true" } });
    expect(screen.queryByRole("button", { name: words.en.rename })).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });

  it.each(SUPPORTED_LOCALES)("saves a new name through the parent in %s", async (locale) => {
    const text = words[locale];
    const { onSaveName } = show({ locale, path: { ...base, savedName: "Old name" } });
    await press(text.rename);
    expect(field(locale)).toHaveFocus();
    expect(field(locale)).toHaveValue("Old name");
    expect(field(locale)).toHaveAttribute("maxlength", String(PATH_NAME_MAX_LENGTH));
    expect(field(locale)).toHaveAccessibleDescription(text.hint);
    fireEvent.change(field(locale), { target: { value: "  New name  " } });
    const waiting = hold(onSaveName);
    await press(text.save);
    expect(screen.getByRole("status")).toHaveTextContent(text.saving);
    expect(onSaveName).toHaveBeenCalledTimes(1);
    expect(onSaveName.mock.calls[0]).toEqual(["p-1", "New name"]);
    await waiting.answer({ ok: true });
    expect(title()).toHaveTextContent("New name");
    expect(screen.getByRole("status")).toHaveTextContent(text.saved);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("button", { name: text.rename })).toHaveFocus();
  });

  it.each(SUPPORTED_LOCALES)(
    "keeps the last saved name when saving fails in %s",
    async (locale) => {
      const text = words[locale];
      const { onSaveName, onOpenCourse } = show({
        locale,
        path: { ...base, savedName: "Old name" },
      });
      onSaveName.mockResolvedValueOnce({ ok: false });
      await press(text.rename);
      fireEvent.change(field(locale), { target: { value: "New name" } });
      await press(text.save);
      expect(screen.getByRole("status")).toHaveTextContent(text.failed);
      expect(title()).toHaveTextContent("Old name");
      expect(field(locale)).toHaveValue("New name");
      // The curricula still open, and nothing is tried again unasked.
      fireEvent.click(screen.getByRole("button", { name: `${text.open} Course A` }));
      expect(onOpenCourse).toHaveBeenCalledWith("k-1");
      expect(onSaveName).toHaveBeenCalledTimes(1);
      await press(text.save);
      expect(onSaveName).toHaveBeenCalledTimes(2);
      expect(title()).toHaveTextContent("New name");
    },
  );

  it.each([
    ["a rejection", (held: ReturnType<typeof hold>) => held.reject()],
    ["an unclear answer", (held: ReturnType<typeof hold>) => held.answer({})],
    ["no answer", (held: ReturnType<typeof hold>) => held.answer(undefined)],
  ])("leaves the default name after %s when none was ever saved", async (_, end) => {
    const { onSaveName } = show();
    await press(words.en.rename);
    type("New name");
    const held = hold(onSaveName);
    await press(words.en.save);
    await end(held);
    expect(screen.getByRole("status")).toHaveTextContent(words.en.failed);
    expect(title()).toHaveTextContent(words.en.defaultName);
  });

  it("saves once however fast the button is pressed, and opens curricula meanwhile", async () => {
    const { onSaveName, onOpenCourse } = show();
    await press(words.en.rename);
    type("New name");
    const held = hold(onSaveName);
    const save = screen.getByRole("button", { name: words.en.save });
    await act(async () => {
      fireEvent.click(save);
      fireEvent.click(save);
      fireEvent.submit(field().closest("form")!);
    });
    await press(words.en.save);
    expect(onSaveName).toHaveBeenCalledTimes(1);
    expect(save).toHaveAttribute("aria-disabled", "true");
    expect(field()).toHaveAttribute("readonly");
    fireEvent.click(screen.getByRole("button", { name: `${words.en.open} Course B` }));
    expect(onOpenCourse).toHaveBeenCalledWith("k-2");
    await held.answer({ ok: true });
    expect(onSaveName).toHaveBeenCalledTimes(1);
  });

  it("saves from the keyboard, and not a blank or unchanged name", async () => {
    const { onSaveName } = show({ path: { ...base, savedName: "Old name" } });
    await press(words.en.rename);
    type("   ");
    expect(screen.getByRole("status")).toHaveTextContent(words.en.needName);
    expect(screen.getByRole("button", { name: words.en.save })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await press(words.en.save);
    expect(onSaveName).not.toHaveBeenCalled();
    type(" Old name ");
    await act(async () => {
      fireEvent.submit(field().closest("form")!);
    });
    expect(onSaveName).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();

    await press(words.en.rename);
    type("Typed name");
    await act(async () => {
      fireEvent.submit(field().closest("form")!);
    });
    expect(onSaveName).toHaveBeenCalledExactlyOnceWith("p-1", "Typed name");
  });

  it("keeps a typed name within the limit and drops it on cancel", async () => {
    const { onSaveName } = show({ path: { ...base, savedName: "Old name" } });
    await press(words.en.rename);
    type("y".repeat(PATH_NAME_MAX_LENGTH + 7));
    expect(field()).toHaveValue("y".repeat(PATH_NAME_MAX_LENGTH));
    await press(words.en.cancel);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(title()).toHaveTextContent("Old name");
    expect(screen.getByRole("button", { name: words.en.rename })).toHaveFocus();
    await press(words.en.rename);
    expect(field()).toHaveValue("Old name");
    expect(onSaveName).not.toHaveBeenCalled();
  });

  it("takes the server's name over one saved here once the parent hands it over", async () => {
    const { again } = show({ path: { ...base, savedName: "Old name" } });
    await rename("New name");
    expect(title()).toHaveTextContent("New name");
    again({ path: { ...base, savedName: "Server name" } });
    expect(title()).toHaveTextContent("Server name");
  });

  it.each([
    ["the account", { contextKey: "ctx-b", path: { ...base, contextKey: "ctx-b" } }],
    [
      "the beneficiary",
      { beneficiaryReference: "b-2", path: { ...base, beneficiaryReference: "b-2" } },
    ],
    ["the path", { path: { ...base, reference: "p-2" } }],
  ])("drops the draft and the messages when %s changes", async (_, next) => {
    const { again, onSaveName } = show();
    onSaveName.mockResolvedValueOnce({ ok: false });
    await rename("Draft name");
    expect(screen.getByRole("status")).toHaveTextContent(words.en.failed);
    again(next);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(screen.queryByDisplayValue("Draft name")).toBeNull();
    expect(title()).toHaveTextContent(words.en.defaultName);
  });

  it.each([
    ["the viewing right is withdrawn", { path: { ...base, canView: false } }],
    ["the family context changes", { contextKey: "ctx-b" }],
    ["the path is taken away", { path: null }],
  ])("hides everything at once when %s, and comes back clean", async (_, gone) => {
    const { again, container, onSaveName } = show({ path: { ...base, savedName: "Old name" } });
    await rename("New name");
    await press(words.en.rename);
    type("Draft name");
    again(gone);
    expect(container).toBeEmptyDOMElement();
    again({ contextKey: "ctx-a", path: { ...base, savedName: "Old name" } });
    expect(title()).toHaveTextContent("Old name");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(container.textContent).not.toMatch(/New name|Draft name/);
    expect(onSaveName).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["saved", { ok: true }],
    ["failed", { ok: false }],
  ])(
    "ignores an old answer that %s, even after the same beneficiary returns",
    async (_, result) => {
      const { again, onSaveName, container } = show({ path: { ...base, savedName: "Old name" } });
      await press(words.en.rename);
      type("New name");
      const old = hold(onSaveName);
      await press(words.en.save);
      again({ beneficiaryReference: "b-2", path: { ...base, beneficiaryReference: "b-2" } });
      again({ beneficiaryReference: "b-1", path: { ...base, savedName: "Old name" } });
      await old.answer(result);
      expect(title()).toHaveTextContent("Old name");
      expect(container.textContent).not.toContain("New name");
      expect(screen.getByRole("status")).toBeEmptyDOMElement();
      expect(screen.queryByRole("textbox")).toBeNull();

      // The old request does not keep the returned path from saving.
      await rename("Later name");
      expect(onSaveName).toHaveBeenCalledTimes(2);
      expect(title()).toHaveTextContent("Later name");
    },
  );

  it("ignores an old answer while another beneficiary's path is on screen", async () => {
    const { again, onSaveName } = show();
    await press(words.en.rename);
    type("New name");
    const old = hold(onSaveName);
    await press(words.en.save);
    const other = { ...base, reference: "p-2", beneficiaryReference: "b-2", savedName: "Other" };
    again({ beneficiaryReference: "b-2", path: other });
    await old.answer({ ok: true });
    expect(title()).toHaveTextContent("Other");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("shows names as text and lets long ones wrap on a narrow screen", () => {
    const long = "Curriculum".repeat(30);
    const { container } = show({
      path: {
        ...base,
        savedName: "<b>name</b>",
        courses: [
          { reference: "k-1", name: long },
          { reference: "k-2", name: "<i>B</i>" },
        ],
      },
    });
    expect(container.querySelector("b, i")).toBeNull();
    expect(title()).toHaveTextContent("<b>name</b>");
    const region = screen.getByRole("region");
    expect(region.className).toContain("[overflow-wrap:anywhere]");
    expect(region.className).toContain("min-w-0");
    expect(region.innerHTML).not.toMatch(/truncate|whitespace-nowrap|overflow-hidden|line-clamp/);
    for (const row of screen.getAllByRole("listitem")) expect(row.className).toContain("flex-wrap");
    for (const one of screen.getAllByRole("button")) expect(one.className).toContain("min-h-11");
  });
});
