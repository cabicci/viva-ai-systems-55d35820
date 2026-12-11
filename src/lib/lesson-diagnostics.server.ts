import { setResponseHeader } from "@tanstack/react-start/server";
import { resolveVerifiedRequestUser } from "./ssr-request-auth.server";
import { assertAdminRole } from "./admin-role.server";

export async function requireLessonDiagnosticsAdmin() {
  setResponseHeader("Cache-Control", "private, no-store");
  const user = await resolveVerifiedRequestUser();
  if (!user?.verifiedSecondFactor) throw new Error("FORBIDDEN");
  await assertAdminRole(user);
}
