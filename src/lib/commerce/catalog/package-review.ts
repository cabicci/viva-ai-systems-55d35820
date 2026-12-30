import type { SelectionResult } from "./package-selection";
// Only the calling learner's choices and the resulting path contents are needed
// here. Pricing policy, internal editions and other learners stay on the server.
export function packageReview(result: SelectionResult) {
  if (!result.ok) return result;
  return { ok: true as const, alreadyOwned: result.alreadyOwned, paths: result.paths };
}
export type PackageReview = ReturnType<typeof packageReview>;
