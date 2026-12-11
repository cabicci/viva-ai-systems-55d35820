-- The released app reads time totals. It does not run a client time tracker.
REVOKE EXECUTE ON FUNCTION public.increment_user_activity_time(integer)
  FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.increment_user_activity_time(integer) TO service_role;
--> statement-breakpoint
-- The statistics tables have owner-read policies. The streak writer runs as its owner.
REVOKE ALL PRIVILEGES ON TABLE public.user_activity_time, public.user_streaks, public.user_mission_state
  FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
GRANT SELECT ON TABLE public.user_activity_time, public.user_streaks TO authenticated;
--> statement-breakpoint
-- Personal mission marks sync independently of reviewed submissions and grades.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.user_mission_state TO authenticated;
