import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import type { AdminData } from "@/lib/commerce/contracts";
import { commerceProductLabel, deliveryLabel, type CommerceCopy } from "@/lib/commerce/copy";
import { useLocale } from "@/lib/locale/locale-context";
import { previewCommerceInvitation } from "@/lib/commerce/commerce.functions";
import { Button } from "@/components/ui/button";
import { Field, Select, Panel, type RunCommand } from "./AdminShared";
export function AdminGroups({
  data,
  w,
  run,
  busy,
  onInvitations,
}: {
  data: AdminData;
  w: CommerceCopy;
  run: RunCommand;
  busy: boolean;
  onInvitations?: () => void;
}) {
  const { locale } = useLocale();
  const [group, setGroup] = useState(""),
    [localError, setError] = useState(""),
    [html, setHtml] = useState("");
  const previewFn = useServerFn(previewCommerceInvitation);
  const invitations = data.invitations.filter((i) => i.group_id === group);
  return (
    <Panel title={w.groups}>
      <Button variant="outline" disabled={busy || !onInvitations} onClick={onInvitations}>
        {w.canonicalInvitations}
      </Button>
      <Select
        label={w.groupName}
        value={group}
        onChange={(v) => {
          setGroup(v);
          setHtml("");
          setError("");
        }}
        options={[["", w.select], ...data.groups.map((g) => [g.id, g.name] as const)]}
      />
      {group && (
        <>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void run("group_state", { id: group, state: "paused" })}
            >
              {w.pause}
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void run("group_state", { id: group, state: "ready" })}
            >
              {w.resume}
            </Button>
          </div>
          <p>
            {data.groups.find((x) => x.id === group)?.send_state === "paused" ? w.paused : w.ready}
          </p>
          <div className="space-y-2">
            {invitations.map((i) => (
              <article key={i.id} className="flex flex-wrap items-center gap-3 rounded border p-3">
                <bdi>{i.email}</bdi>
                <span>
                  {commerceProductLabel(i.package, locale)} ·{" "}
                  {i.revoked_at ? w.revoked : i.accepted_at ? w.accepted : w.pending} ·{" "}
                  {deliveryLabel(i.delivery, w)} · {w[i.send_status as "unknown"] ?? w.not_sent}
                </span>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={async () => {
                    try {
                      const content = await previewFn({ data: { id: i.id } });
                      setHtml(content.html);
                    } catch {
                      setError(w.error);
                    }
                  }}
                >
                  {w.mailPreview}
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void run("revoke_invitation", { id: i.id, reason: w.inviteRevoked })
                  }
                >
                  {w.inviteRevoked}
                </Button>
                {i.send_status === "unknown" && (
                  <MailReconcile id={i.id} w={w} run={run} busy={busy} />
                )}
              </article>
            ))}
          </div>
        </>
      )}
      {html && (
        <div>
          <Button variant="outline" onClick={() => setHtml("")}>
            {w.back}
          </Button>
          <iframe
            title={w.mailPreview}
            sandbox=""
            srcDoc={html}
            className="h-[650px] w-full rounded border"
          />
        </div>
      )}
      {localError && (
        <p role="alert" className="text-destructive">
          {localError}
        </p>
      )}
    </Panel>
  );
}

function MailReconcile({
  id,
  w,
  run,
  busy,
}: {
  id: string;
  w: CommerceCopy;
  run: RunCommand;
  busy: boolean;
}) {
  const [provider, setProvider] = useState(""),
    [reason, setReason] = useState("");
  return (
    <form
      className="flex flex-wrap gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void run("reconcile_mail", { id, provider_id: provider, reason });
      }}
    >
      <Field label={w.reference} value={provider} onChange={setProvider} required />
      <Field label={w.reason} value={reason} onChange={setReason} required />
      <Button type="submit" disabled={busy || !provider || !reason}>
        {w.save}
      </Button>
    </form>
  );
}
