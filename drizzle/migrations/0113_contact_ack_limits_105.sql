-- Contact acknowledgements only. Keep intake, owner review and withdrawal independent.
ALTER TABLE public.contact_acknowledgement_outbox
  ADD COLUMN ack_reserved_at timestamptz,
  ADD COLUMN ack_limited_at timestamptz;
--> statement-breakpoint
CREATE INDEX contact_ack_recipient_window_idx
  ON public.contact_acknowledgement_outbox (lower(btrim(recipient)),
    (coalesce(ack_reserved_at, CASE WHEN provider_email_id IS NOT NULL
      OR automation_send_started_at IS NOT NULL THEN first_attempt_at END)))
  WHERE automation_action='acknowledgement';
--> statement-breakpoint
CREATE OR REPLACE FUNCTION billing.contact_automation_eligible(p_id uuid,p_owner text,p_at timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.contact_acknowledgement_outbox%ROWTYPE;
        parent public.contact_acknowledgement_outbox%ROWTYPE;
BEGIN
 SELECT * INTO o FROM public.contact_acknowledgement_outbox WHERE id=p_id;
 IF NOT FOUND OR o.intake_state<>'accepted' OR o.blocked OR o.automation_withdrawn_at IS NOT NULL THEN RETURN false; END IF;
 SELECT * INTO parent FROM public.contact_acknowledgement_outbox
 WHERE id=coalesce(o.automation_parent_id,o.id);
 IF NOT FOUND THEN RETURN false; END IF;
 IF NOT billing.contact_recipients_active(ARRAY[lower(parent.recipient),lower(o.recipient)]) THEN RETURN false; END IF;
 IF o.automation_action='owner_review' THEN
   IF NOT FOUND OR parent.blocked OR parent.automation_processing_consent IS DISTINCT FROM true
     OR parent.automation_withdrawn_at IS NOT NULL OR parent.automation_action<>'acknowledgement' THEN RETURN false; END IF;
 END IF;

 IF EXISTS(SELECT 1 FROM public.contact_mail_receipts r
   JOIN public.contact_acknowledgement_outbox m ON m.id=r.outbox_id
   WHERE lower(m.recipient)=lower(o.recipient) AND r.event_type IN
     ('email.bounced','email.failed','email.complained','email.suppressed')) THEN RETURN false; END IF;
 IF o.automation_action='acknowledgement' THEN RETURN o.ack_limited_at IS NULL; END IF;
 IF p_owner IS NULL OR lower(p_owner)<>o.recipient OR o.automation_due_at>p_at OR
    NOT billing.contact_automation_business_hours(p_at) THEN RETURN false; END IF;
 RETURN NOT EXISTS(SELECT 1 FROM public.contact_mail_receipts r
   JOIN public.contact_acknowledgement_outbox m ON m.id=r.outbox_id
   WHERE lower(m.recipient)=lower(parent.recipient) AND r.event_type IN
     ('email.bounced','email.failed','email.complained','email.suppressed'));
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION billing.contact_automation_row_state(o public.contact_acknowledgement_outbox,p_owner text,p_at timestamptz)
RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE
   WHEN o.intake_state='closed_manual' THEN 'closed_manual'
   WHEN o.automation_withdrawn_at IS NOT NULL THEN 'withdrawn'
   WHEN o.intake_state='uncertain' OR (o.intake_state='reserved' AND o.intake_lease_until<=p_at) THEN 'intake_reconciliation_required'
   WHEN o.intake_state='reserved' AND o.intake_started_at IS NOT NULL THEN 'intake_in_flight'
   WHEN o.intake_state='reserved' THEN 'intake_reserved'
   WHEN o.provider_email_id IS NOT NULL THEN 'accepted'
   WHEN o.blocked OR o.ack_limited_at IS NOT NULL THEN 'blocked'
   WHEN o.first_attempt_at<=p_at-interval '23 hours' THEN 'retry_window_expired'
   WHEN o.created_at<=p_at-interval '7 days' THEN 'message_window_expired'
   WHEN o.automation_action='owner_review' AND (p_owner IS NULL OR o.recipient<>lower(p_owner)) THEN 'owner_reconciliation_required'
   WHEN o.automation_send_started_at IS NOT NULL AND o.lease_until>p_at THEN 'send_in_flight'
   ELSE 'pending' END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.begin_contact_mail_send(p_id uuid,p_claim uuid,p_owner text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.contact_acknowledgement_outbox%ROWTYPE;
        source public.contact_acknowledgement_outbox%ROWTYPE; instant timestamptz;
BEGIN
 IF NOT billing.communications_starts_open() THEN RETURN false; END IF;
 SELECT * INTO o FROM public.contact_acknowledgement_outbox WHERE id=p_id;
 IF NOT FOUND OR o.claim_token IS DISTINCT FROM p_claim OR o.lease_until<=clock_timestamp() OR o.provider_email_id IS NOT NULL THEN RETURN false; END IF;
 SELECT * INTO source FROM public.contact_acknowledgement_outbox WHERE id=coalesce(o.automation_parent_id,o.id);
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM billing.lock_contact_requests(ARRAY[p_id]);
 IF NOT billing.lc09_contact_recipient_active(source.recipient) THEN
   PERFORM public.withdraw_contact_automation(source.id);
   RETURN false;
 END IF;
 IF NOT billing.contact_automation_eligible(p_id,p_owner,clock_timestamp()) THEN RETURN false; END IF;
 -- A claim is not a send. Serialize only acknowledgement starts for one
 -- recipient, after family and lifecycle locks, before outbox rows.
 IF o.automation_action='acknowledgement' THEN
   PERFORM pg_advisory_xact_lock(hashtextextended('contact-ack:'||lower(btrim(o.recipient)),0));
 END IF;
 -- Lock the parent after every lifecycle and before the child.
 PERFORM 1 FROM public.contact_acknowledgement_outbox WHERE id=source.id FOR KEY SHARE;
 SELECT * INTO o FROM public.contact_acknowledgement_outbox WHERE id=p_id FOR UPDATE;
 instant:=clock_timestamp();
 IF o.claim_token IS DISTINCT FROM p_claim OR p_claim IS NULL OR o.lease_until IS NULL
    OR o.lease_until<=instant OR o.provider_email_id IS NOT NULL OR o.automation_send_started_at IS NOT NULL
    OR o.blocked OR o.automation_withdrawn_at IS NOT NULL THEN RETURN false; END IF;
 IF NOT billing.contact_automation_eligible(p_id,p_owner,instant) OR
   o.first_attempt_at<=instant-interval '23 hours' OR o.created_at<=instant-interval '7 days' THEN
   UPDATE public.contact_acknowledgement_outbox SET lease_until=NULL,claim_token=NULL
   WHERE id=p_id AND claim_token=p_claim AND automation_send_started_at IS NULL;
   RETURN false;
 END IF;
 -- The same immutable outbox ID keeps its provider idempotency key on retry.
 -- Count earlier deliveries made before rollout using their first claim time.
 IF o.automation_action='acknowledgement' AND o.ack_reserved_at IS NULL AND (
   SELECT count(*) FROM (
     SELECT 1 FROM public.contact_acknowledgement_outbox m
     WHERE m.automation_action='acknowledgement' AND m.id<>o.id
       AND lower(btrim(m.recipient))=lower(btrim(o.recipient))
       AND coalesce(m.ack_reserved_at, CASE WHEN m.provider_email_id IS NOT NULL
         OR m.automation_send_started_at IS NOT NULL THEN m.first_attempt_at END)>instant-interval '24 hours'
     LIMIT 2
   ) recent
 ) >= 2 THEN
   -- Do not use blocked: a parent block would also cancel the owner's copy.
   UPDATE public.contact_acknowledgement_outbox SET ack_limited_at=instant,first_attempt_at=NULL,
     lease_until=NULL,claim_token=NULL WHERE id=p_id;
   RETURN false;
 END IF;
 UPDATE public.contact_acknowledgement_outbox SET automation_send_started_at=instant,
   ack_reserved_at=CASE WHEN o.automation_action='acknowledgement' THEN coalesce(o.ack_reserved_at,instant) ELSE o.ack_reserved_at END
 WHERE id=p_id AND claim_token=p_claim AND lease_until>clock_timestamp() AND NOT blocked
   AND automation_withdrawn_at IS NULL AND provider_email_id IS NULL AND automation_send_started_at IS NULL;
 RETURN FOUND;
END;
$$;
