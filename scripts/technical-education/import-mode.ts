export function technicalImportMode(
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): "prepare" | "apply" {
  if (args.length === 1 && args[0] === "--prepare") return "prepare";
  if (
    args.length === 1 &&
    args[0] === "--apply" &&
    env.CI === undefined &&
    env.GITHUB_ACTIONS === undefined &&
    env.VITEST === undefined &&
    env.JEST_WORKER_ID === undefined &&
    env.NODE_TEST_CONTEXT === undefined &&
    env.NODE_ENV !== "test" &&
    env.BUN_ENV !== "test"
  ) {
    return "apply";
  }
  throw new Error("Technical import mode is invalid or unavailable");
}
