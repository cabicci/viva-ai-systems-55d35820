-- Keep the existing function identity, ACLs and policy dependencies.
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO billing, public, pg_temp
AS $$
DECLARE
  actor uuid := auth.uid();
BEGIN
  IF _user_id IS NULL THEN RETURN false; END IF;
  -- Checking another user's role is also an administrative privilege.
  IF _role = 'admin'::public.app_role OR _user_id IS DISTINCT FROM actor THEN
    IF actor IS NULL THEN
      IF billing.is_service_role_caller() IS NOT TRUE THEN RETURN false; END IF;
    ELSIF (auth.jwt() ->> 'aal') IS DISTINCT FROM 'aal2' THEN
      RETURN false;
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM billing.account_deletion_lifecycle WHERE user_id = actor)
     OR billing.account_deletion_blocked(_user_id) THEN
    RETURN false;
  END IF;
  RETURN public.lc09_previous_has_role(_user_id, _role);
END;
$$;
