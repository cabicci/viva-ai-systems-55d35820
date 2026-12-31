-- Private rehearsal against the installed reader, after 0075. No new grants.
DO $curriculum$
DECLARE
 source text:=pg_catalog.pg_get_functiondef('curriculum_private.access(uuid,text,text,text,text,uuid)'::regprocedure);
 prior text:=$before$RETURN billing.paid_line_end(p_user,p_area,p_child) IS NOT NULL OR billing.commercial_course_owned(p_user,p_area,p_course,p_child)$before$;
 replacement text:=$after$RETURN billing.paid_line_end(p_user,p_area,p_child) IS NOT NULL OR billing.commercial_course_owned(p_user,p_area,p_course,p_child)
  OR billing.package_target_active(p_user,coalesce(p_child,p_user),p_area,
       billing.package_lesson_target(p_user,coalesce(p_child,p_user),p_area,p_course,p_lesson,p_locale)) IS TRUE$after$;
BEGIN
 IF (length(source)-length(replace(source,prior,'')))<>length(prior)
   OR strpos(source,'billing.package_target_active(')<>0
 THEN RAISE EXCEPTION 'UNEXPECTED_PACKAGE_READER'; END IF;
 EXECUTE replace(source,prior,replacement);
END $curriculum$;
