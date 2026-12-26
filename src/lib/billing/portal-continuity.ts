// Never reinterpret a historical or unclassified subscription as a Live one.
export function portalModeForExistingSubscription(environment: unknown): "live" | "unavailable" {
  return environment === "live" ? "live" : "unavailable";
}
