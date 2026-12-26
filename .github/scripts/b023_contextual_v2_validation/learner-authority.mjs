// These are the only two RPC names called by the disposable learner check.
export function authorityFailureMessage(name, response) {
  const check = name === "has_role" || name === "get_my_billing_access_tier"
    ? name
    : "unknown check";
  const status = response?.status;
  const suffix = Number.isInteger(status) && status >= 100 && status <= 599
    ? ` (HTTP ${status})`
    : "";
  return `Local learner authority check failed: ${check}${suffix}`;
}

export function authorityLabel(verified) {
  return verified === true
    ? "Verified non-admin learner with disposable Pro Plus and technical grants"
    : "Not verified: learner authority checks did not both pass.";
}
