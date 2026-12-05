CREATE INDEX "audit_logs_occurred_id_idx" ON "audit_logs" USING btree ("occurred_at","id");--> statement-breakpoint
CREATE INDEX "audit_logs_correlation_idx" ON "audit_logs" USING btree ("correlation_id");--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_type_valid" CHECK ("audit_logs"."actor_type" ~ '^[a-z][a-z0-9_-]{1,31}$');--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_bounded" CHECK ("audit_logs"."actor_id" IS NULL OR (char_length("audit_logs"."actor_id") BETWEEN 1 AND 128 AND "audit_logs"."actor_id" !~ '[[:cntrl:]]'));--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_action_valid" CHECK ("audit_logs"."action" ~ '^[a-z][a-z0-9_.-]{2,127}$');--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_target_type_valid" CHECK ("audit_logs"."target_type" IS NULL OR "audit_logs"."target_type" ~ '^[a-z][a-z0-9_-]{1,63}$');--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_target_id_bounded" CHECK ("audit_logs"."target_id" IS NULL OR (char_length("audit_logs"."target_id") BETWEEN 1 AND 128 AND "audit_logs"."target_id" !~ '[[:cntrl:]]'));--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_outcome_valid" CHECK ("audit_logs"."outcome" in ('success', 'failure', 'denied'));--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_correlation_id_valid" CHECK ("audit_logs"."correlation_id" IS NULL OR "audit_logs"."correlation_id" ~ '^[A-Za-z0-9._:-]{8,128}$');--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_metadata_object_bounded" CHECK (jsonb_typeof("audit_logs"."metadata") = 'object' AND pg_column_size("audit_logs"."metadata") <= 32768);--> statement-breakpoint
REVOKE ALL ON TABLE "audit_logs" FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON TABLE "audit_logs" FROM "api_public", "api_admin", "worker";--> statement-breakpoint
GRANT SELECT ON TABLE "audit_logs" TO "api_admin", "worker";--> statement-breakpoint
GRANT INSERT ("actor_type", "actor_id", "action", "target_type", "target_id", "outcome", "correlation_id", "metadata") ON TABLE "audit_logs" TO "api_admin", "worker";

