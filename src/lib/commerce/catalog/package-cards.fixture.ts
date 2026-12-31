// Test fixture. Only the approved migration runner can install the reviewed SQL.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const withdrawCardExecution = `-- Withdraw access without removing any balances, activations or card history.
REVOKE EXECUTE ON FUNCTION public.package_discount_command(jsonb),
  public.package_discount_prepare(text,uuid), public.package_discount_confirm(uuid)
  FROM PUBLIC,anon,authenticated,service_role;
`;

export function cardInstallation() {
  const body = ["discounts", "checkout"]
    .map(
      (p) =>
        readFileSync("drizzle/proposed/package_" + p + ".sql", "utf8")
          .replace(/\r\n/g, "\n")
          .trim() + "\n",
    )
    .join("\n");
  const sql =
    `DO $install_package_cards_0104$
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_namespace WHERE nspname='billing'
      AND pg_catalog.pg_get_userbyid(nspowner)=current_user
  ) OR 14<>(
    SELECT count(*) FROM pg_catalog.pg_proc WHERE oid IN (
      pg_catalog.to_regprocedure('public.has_role(uuid,public.app_role)'),
      pg_catalog.to_regprocedure('billing.package_audience(jsonb)'),
      pg_catalog.to_regprocedure('billing.package_editor_immutable()'),
      pg_catalog.to_regprocedure('billing.package_is_family(jsonb)'),
      pg_catalog.to_regprocedure('billing.package_family_active(uuid)'),
      pg_catalog.to_regprocedure('billing.package_owned(uuid,uuid,text)'),
      pg_catalog.to_regprocedure('public.package_account_read()'),
      pg_catalog.to_regprocedure('public.package_public_prices()'),
      pg_catalog.to_regprocedure('billing.commerce_assert_identity(uuid)'),
      pg_catalog.to_regprocedure('billing.commercial_account_allowed(uuid)'),
      pg_catalog.to_regprocedure('curriculum_private.child_allowed(uuid,uuid)'),
      pg_catalog.to_regprocedure('billing.package_catalog(text)'),
      pg_catalog.to_regprocedure('billing.accept_package_quote(uuid,uuid,text,uuid[])'),
      pg_catalog.to_regprocedure('billing.package_recipient_ok(uuid,uuid,jsonb)')
    ) AND pg_catalog.pg_get_userbyid(proowner)=current_user
  ) THEN RAISE EXCEPTION 'PACKAGE_OWNER_REQUIRED'; END IF;
  PERFORM pg_catalog.set_config('lock_timeout','2s',true);
` +
    body +
    `  GRANT EXECUTE ON FUNCTION public.package_discount_command(jsonb),
    public.package_discount_prepare(text,uuid), public.package_discount_confirm(uuid) TO authenticated;
END;
$install_package_cards_0104$;
`;
  if (
    createHash("sha256").update(sql).digest("hex") !==
    "2b855032e84bd3160a9aadcceeceeca4ce73f047559f78265d5256809269d36f"
  )
    throw new Error("Unreviewed package card installation");
  return sql;
}
