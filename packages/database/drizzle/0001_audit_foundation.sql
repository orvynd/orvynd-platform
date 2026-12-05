CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" text,
	"action" text NOT NULL,
	"target_type" text,
	"target_id" text,
	"outcome" text NOT NULL,
	"correlation_id" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX "audit_logs_occurred_at_idx" ON "audit_logs" USING btree ("occurred_at");--> statement-breakpoint
CREATE INDEX "audit_logs_actor_idx" ON "audit_logs" USING btree ("actor_type","actor_id");--> statement-breakpoint
CREATE INDEX "audit_logs_target_idx" ON "audit_logs" USING btree ("target_type","target_id");
--> statement-breakpoint
REVOKE ALL ON TABLE "audit_logs" FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON TABLE "audit_logs" FROM "api_public", "api_admin", "worker";
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE "audit_logs" TO "api_admin", "worker";
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "orvynd_reject_audit_mutation"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $orvynd$
BEGIN
	RAISE EXCEPTION 'audit_logs is append-only'
		USING ERRCODE = 'insufficient_privilege';
	RETURN NULL;
END;
$orvynd$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "orvynd_reject_audit_mutation"() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "orvynd_reject_audit_mutation"() TO "api_admin", "worker";
--> statement-breakpoint
CREATE TRIGGER "audit_logs_reject_update_delete"
BEFORE UPDATE OR DELETE ON "audit_logs"
FOR EACH ROW
EXECUTE FUNCTION "orvynd_reject_audit_mutation"();
--> statement-breakpoint
CREATE TRIGGER "audit_logs_reject_truncate"
BEFORE TRUNCATE ON "audit_logs"
FOR EACH STATEMENT
EXECUTE FUNCTION "orvynd_reject_audit_mutation"();