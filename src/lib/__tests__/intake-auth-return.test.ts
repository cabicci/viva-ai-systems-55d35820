import { defaultParseSearch, defaultStringifySearch } from "@tanstack/react-router";
import { expect, it } from "vitest";
import {
  authReturnNavigation,
  parseRecoveryIntentSearch,
  recoveryRedirectUrl,
} from "../auth-return";
import { COURSE_AREAS } from "../course-system/contract";
import {
  isSafeAuthReturn,
  kidsSignupRedirect,
  parseAuthIntentSearch,
  type AuthIntentSearch,
} from "../kids/auth-intent";
import { SUPPORTED_LOCALES } from "../locale/types";

const origin = "https://local.example.test";
const course = { intakeArea: "technical", intakeCourse: "Course-1" } as const;
const secret = {
  email: "learner@example.test",
  profileId: "child",
  order: "private",
  url: "https://example.test/",
};

it.each(SUPPORTED_LOCALES)(
  "retains only the selected course, view and language across authentication in %s",
  (locale) => {
    for (const area of COURSE_AREAS) {
      for (const [choice, destination] of [
        [{}, {}],
        [{ intakeLesson: "M01-L02" }, { lesson: "M01-L02" }],
        [{ intakeView: "contents" }, { view: "contents" }],
      ] as const) {
        const intent = { locale, intakeArea: area, intakeCourse: course.intakeCourse, ...choice };
        const incoming = defaultParseSearch(defaultStringifySearch({ ...intent, ...secret }));
        const login = parseAuthIntentSearch(incoming);
        expect(login).toEqual(intent);
        const navigation = {
          to: "/courses/$area/$courseId",
          params: { area, courseId: course.intakeCourse },
          search: { locale, ...destination },
          replace: true,
        };
        expect(authReturnNavigation(login)).toEqual(navigation);
        const signup = new URL(kidsSignupRedirect(origin, login));
        expect(signup.origin).toBe(origin);
        expect(signup.pathname).toBe(`/courses/${area}/Course-1`);
        expect(defaultParseSearch(signup.search)).toEqual(navigation.search);

        const reset = new URL(recoveryRedirectUrl(origin, incoming));
        expect(reset.origin).toBe(origin);
        expect(reset.pathname).toBe("/reset-password");
        expect(defaultParseSearch(reset.search)).toEqual(intent);
        const recovered = parseRecoveryIntentSearch(defaultParseSearch(reset.search));
        expect(authReturnNavigation(recovered)).toEqual(navigation);
      }
    }
  },
);

it.each(["123", "true", "null", "1e3", "A".repeat(80)])(
  "preserves a valid string ID %s through router decoding",
  (id) => {
    const intent = { intakeArea: "ai" as const, intakeCourse: id, intakeLesson: id };
    const reset = new URL(recoveryRedirectUrl(origin, intent));
    const signup = new URL(kidsSignupRedirect(origin, intent));
    expect(defaultParseSearch(reset.search)).toEqual(intent);
    expect(defaultParseSearch(signup.search)).toEqual({ lesson: id });
    expect(authReturnNavigation(defaultParseSearch(reset.search))).toMatchObject({
      params: { area: "ai", courseId: id },
      search: { lesson: id },
    });
  },
);

it("rejects partial, conflicting and malformed intents at every boundary", () => {
  const invalid: Record<string, unknown>[] = [
    { intakeArea: "kids" },
    { intakeCourse: "course" },
    { intakeLesson: "step" },
    { intakeView: "contents" },
    { ...course, intakeArea: "other" },
    { ...course, intakeView: "intro" },
    { ...course, intakeLesson: "a", intakeView: "contents" },
    { ...course, returnTo: "/account" },
    { ...course, returnTo: "/learn/intro/lesson" },
    { ...course, returnTo: "https://external.example/" },
    { ...course, intent: "kids" },
  ];
  for (const value of [
    "",
    " ",
    "a ",
    "a\n",
    "-start",
    "A".repeat(81),
    "../a",
    "a?x=b",
    "a#b",
    "a/b",
    "a%2Fb",
    "https://example.test/",
    1,
    null,
    ["a", "b"],
    {},
  ]) {
    invalid.push({ ...course, intakeCourse: value }, { ...course, intakeLesson: value });
  }
  for (const raw of invalid) {
    const source = { ...raw, ...secret, locale: "en" };
    expect(parseAuthIntentSearch(source)).toEqual({ locale: "en" });
    expect(authReturnNavigation(source).to).toBe("/dashboard");
    expect(kidsSignupRedirect(origin, source as AuthIntentSearch)).toBe(
      origin + "/dashboard?locale=en",
    );
    expect(recoveryRedirectUrl(origin, source)).toBe(origin + "/reset-password?locale=en");
  }
});

it("keeps the plain return allowlist and ordinary signup email, without forwarding unsafe language or child information", () => {
  expect(parseAuthIntentSearch({ email: secret.email })).toMatchObject({ email: secret.email });
  for (const returnTo of [
    "/courses/technical/Course-1",
    "/account?lesson=1",
    "/learn/intro/step?lesson=1",
  ]) {
    expect(isSafeAuthReturn(returnTo)).toBe(false);
    expect(authReturnNavigation({ returnTo }).to).toBe("/dashboard");
  }
  expect(kidsSignupRedirect(origin, { ...course, locale: "fr", ...secret })).toBe(
    origin + "/courses/technical/Course-1",
  );
  expect(kidsSignupRedirect(origin, { intent: "kids", locale: "en" })).toBe(
    origin + "/kids/family?locale=en",
  );
});
