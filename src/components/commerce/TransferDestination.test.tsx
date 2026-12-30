// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { TransferDestination } from "./TransferDestination";

afterEach(cleanup);

function checkDestination(text: string, expected: readonly string[]) {
  const { container } = render(<TransferDestination value={text} />);
  const destination = container.querySelector("bdi")!;
  expect(destination).toHaveAttribute("dir", "auto");
  expect(destination).toHaveClass("[overflow-wrap:anywhere]");
  expect(destination).not.toHaveClass("break-all");
  expect(destination.textContent).toBe(text);

  const parts = Array.from(destination.querySelectorAll("span")).filter(
    (part) => part.dir === "ltr" || part.classList.contains("[unicode-bidi:isolate-override]"),
  );
  expect(parts.map((part) => part.textContent)).toEqual(expected);
  for (const part of parts) {
    expect(part).toHaveAttribute("dir", "ltr");
    expect(part).toHaveClass("[unicode-bidi:isolate-override]");
  }
  expect(destination).not.toHaveClass("[unicode-bidi:isolate-override]");
}

// The seven measured destinations. Browser checks cover visual order and wrapping.
it.each([
  ["s0", "0000 1111 2222", ["0000 1111 2222"]],
  ["s1", "رقم 013 245 679", ["013 245 679"]],
  ["s2", "+000 123 456", ["+000 123 456"]],
  ["s3", "ZZ00 1234 5678", ["ZZ00 1234 5678"]],
  ["s4", "٠١٢ ٣٤٥ ٦٧٨", ["٠١٢ ٣٤٥ ٦٧٨"]],
  ["s5", "بند 12 يوم 34", ["12", "34"]],
  ["s6", "ZZ00 1234 5678 9012 3456 7890 1234 5678", ["ZZ00 1234 5678 9012 3456 7890 1234 5678"]],
] as const)("preserves the full text and isolates the intended runs for %s", (_, text, parts) => {
  checkDestination(text, parts);
});

it.each([
  ["embedded IBAN", "حساب ZZ00 1234 5678 للتجربة", ["ZZ00 1234 5678"]],
  ["parentheses", "رقم (013 245 679)", ["(013 245 679)"]],
  ["dashes", "رقم 013-245-679 فقط", ["013-245-679"]],
  ["wallet ID", "sample.user@instapay", ["sample.user@instapay"]],
  ["email", "trial+01@example.invalid", ["trial+01@example.invalid"]],
  ["Persian digits", "۰۱۲ ۳۴۵ ۶۷۸", ["۰۱۲ ۳۴۵ ۶۷۸"]],
  ["raw spacing", "  رقم\tZZ00  1234 5678\nفقط  ", ["ZZ00  1234 5678"]],
  ["Arabic name", "مستفيد تجريبي", []],
  ["empty destination", "", []],
] as const)("retains every character for %s", (_, text, parts) => {
  checkDestination(text, parts);
});

it.each([
  "061C",
  "200E",
  "200F",
  "202A",
  "202B",
  "202C",
  "202D",
  "202E",
  "2066",
  "2067",
  "2068",
  "2069",
])("leaves the entire destination alone with explicit bidi control U+%s", (hex) => {
  const control = String.fromCodePoint(Number.parseInt(hex, 16));
  checkDestination("ZZ00 1234" + control + " 5678", []);
  checkDestination("بند 12 يوم " + control + "34", []);
});
