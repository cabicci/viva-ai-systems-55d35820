import type { UiStringKey } from "@/lib/locale/ui-strings";

/** null selects neutral inbox guidance without confirming an account exists. */
export function authFailureKey(
  flow: "signup" | "forgot" | "reset",
  error: unknown,
  uncertain = false,
): UiStringKey | null {
  const { code, status, name } =
    error !== null && typeof error === "object" ? (error as Record<string, unknown>) : {};

  if (flow === "signup" && (code === "email_exists" || code === "user_already_exists")) {
    return null;
  }
  if (
    flow === "forgot" &&
    (code === "over_email_send_rate_limit" ||
      code === "user_not_found" ||
      (status === 429 && code !== "over_request_rate_limit"))
  ) {
    return null;
  }

  if (
    status === 429 ||
    code === "over_request_rate_limit" ||
    (flow === "signup" && code === "over_email_send_rate_limit")
  ) {
    return "auth.error.rateLimit";
  }

  if (name === "AuthRetryableFetchError" || error instanceof TypeError || status === 0) {
    return flow === "signup" ? "auth.signup.error.connection" : "auth.error.connection";
  }

  if (flow !== "forgot" && code === "weak_password") {
    return "auth.error.weak";
  }

  if (flow === "reset") {
    if (code === "same_password") {
      return uncertain ? "auth.reset.error.possibleSuccess" : "auth.reset.error.same";
    }
    if (
      code === "session_expired" ||
      code === "session_not_found" ||
      code === "otp_expired" ||
      code === "refresh_token_not_found" ||
      code === "bad_jwt" ||
      name === "AuthSessionMissingError"
    ) {
      return "auth.reset.linkFailed";
    }
    return "auth.reset.error.failed";
  }

  return flow === "signup" ? "auth.signup.error.failed" : "auth.forgot.error.failed";
}
