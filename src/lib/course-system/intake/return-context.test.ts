import { defaultParseSearch } from "@tanstack/react-router";
import { it, expect } from "vitest";
import { SUPPORTED_LOCALES } from "@/lib/locale/types";
import { authReturnNavigation, recoveryRedirectUrl } from "@/lib/auth-return";
import { parseAuthIntentSearch, kidsSignupRedirect } from "@/lib/kids/auth-intent";
import { intakeLoginUrl, resolveReturningChild, resolveReturningStep } from "./return-context";

it("never substitutes a sibling or a different step after a stale return", () => {
  const children = [{ id: "a" }, { id: "b" }];
  expect(resolveReturningChild(children, "")).toBeUndefined();
  expect(resolveReturningChild(children, "stale")).toBeUndefined();
  expect(resolveReturningChild(children, "b")).toBe("b");
  expect(resolveReturningChild(children.slice(0, 1), "")).toBe("a");
  expect(resolveReturningChild(children.slice(0, 1), "b")).toBeUndefined();
  expect(resolveReturningStep(children, "stale")).toBeUndefined();
  expect(resolveReturningStep(children, "b")).toBe(children[1]);
  expect(resolveReturningStep(children, "")).toBe(children[0]);
});
it.each(SUPPORTED_LOCALES)("round trips only the public lesson coordinates for %s", (locale) => {
  const origin = "https://example.invalid";
  for (const area of ["kids", "ai", "academic", "technical"] as const) {
    const path = intakeLoginUrl(area, "KAI-10", locale, "KAI-10-L04");
    const raw = Object.fromEntries(new URL(path, origin).searchParams);
    const input = { ...raw, profileId: "do-not-copy", password: "not-a-password" };
    const parsed = parseAuthIntentSearch(input);
    const target = "/courses/" + area + "/KAI-10";
    const signup = new URL(kidsSignupRedirect(origin, parsed));
    expect(signup.pathname).toBe(target);
    expect(Object.fromEntries(signup.searchParams)).toEqual({ lesson: "KAI-10-L04", locale });
    const reset = new URL(recoveryRedirectUrl(origin, input));
    expect(reset.search).not.toContain("do-not-copy");
    expect(reset.search).not.toContain("not-a-password");
    expect(authReturnNavigation(Object.fromEntries(reset.searchParams))).toEqual({
      to: "/courses/$area/$courseId",
      params: { area, courseId: "KAI-10" },
      search: { locale, lesson: "KAI-10-L04" },
      replace: true,
    });
  }
});

it("retains numeric-looking course and step IDs when the router decodes a URL", () => {
  const search = defaultParseSearch(intakeLoginUrl("ai", "123", "en", "true").split("?")[1]);
  expect(search).toMatchObject({ intakeCourse: "123", intakeLesson: "true" });
});
