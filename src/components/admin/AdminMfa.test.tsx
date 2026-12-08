import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AdminMfa } from "./AdminMfa";

const sdk = vi.hoisted(() => ({
  getUser: vi.fn(),
  enroll: vi.fn(),
  unenroll: vi.fn(),
  challengeAndVerify: vi.fn(),
  getAuthenticatorAssuranceLevel: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getUser: sdk.getUser, mfa: sdk } },
}));
const factor = {
  id: "factor-a",
  factor_type: "totp",
  friendly_name: "Masaarat Admin",
};
function identity(status?: "verified" | "unverified", id = "admin-a") {
  return {
    data: { user: { id, factors: status ? [{ ...factor, status }] : [] } },
    error: null,
  };
}
function open() {
  render(<AdminMfa userId="admin-a" locale="en" />);
}
async function sendCode(code: string) {
  fireEvent.change(await screen.findByLabelText("Authenticator code"), {
    target: { value: code },
  });
  fireEvent.click(screen.getByRole("button", { name: "Verify code" }));
}
beforeEach(() => {
  vi.resetAllMocks();
  sdk.getUser.mockResolvedValue(identity());
  sdk.enroll.mockResolvedValue({
    data: { id: factor.id, totp: { qr_code: "data:image/svg+xml,test" } },
    error: null,
  });
  sdk.getAuthenticatorAssuranceLevel.mockResolvedValue({
    data: { currentLevel: "aal1" },
    error: null,
  });
});
afterEach(cleanup);

it("waits for explicit setup and verifies a new code before displaying success", async () => {
  open();
  const start = await screen.findByRole("button", {
    name: "Set up an authenticator",
  });
  expect(sdk.enroll).not.toHaveBeenCalled();
  fireEvent.click(start);
  expect(await screen.findByRole("img")).toHaveAttribute(
    "src",
    "data:image/svg+xml,test",
  );
  sdk.challengeAndVerify.mockImplementation(() => {
    sdk.getUser.mockResolvedValue(identity("verified"));
    sdk.getAuthenticatorAssuranceLevel.mockResolvedValue({
      data: { currentLevel: "aal2" },
      error: null,
    });
    return { error: null };
  });
  await sendCode("١٢٣٤٥٦");
  expect(await screen.findByText(/active for this session/)).toBeVisible();
  expect(sdk.challengeAndVerify).toHaveBeenCalledWith({
    factorId: factor.id,
    code: "123456",
  });
  expect(screen.queryByRole("img")).toBeNull();
});
it("challenges an enrolled admin at aal1 and permits retry after a bad code", async () => {
  sdk.getUser.mockResolvedValue(identity("verified"));
  sdk.challengeAndVerify.mockResolvedValue({ error: new Error("invalid") });
  open();
  await sendCode("123456");
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(screen.queryByText(/active for this session/)).toBeNull();
  expect(sdk.enroll).not.toHaveBeenCalled();
});
it("does not enroll after the account has changed", async () => {
  open();
  const start = await screen.findByRole("button", {
    name: "Set up an authenticator",
  });
  sdk.getUser.mockResolvedValue(identity(undefined, "other"));
  fireEvent.click(start);
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(sdk.enroll).not.toHaveBeenCalled();
});
it("does not discard a factor that another session has already verified", async () => {
  sdk.getUser.mockResolvedValue(identity("unverified"));
  open();
  const restart = await screen.findByRole("button", {
    name: /Discard unfinished/,
  });
  sdk.getUser.mockResolvedValue(identity("verified"));
  fireEvent.click(restart);
  expect(await screen.findByLabelText("Authenticator code")).toBeVisible();
  expect(sdk.unenroll).not.toHaveBeenCalled();
  expect(sdk.enroll).not.toHaveBeenCalled();
});
