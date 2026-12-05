CREATE TABLE "modules" (
	"id" text PRIMARY KEY NOT NULL,
	"state" text NOT NULL,
	"dependencies" text[] DEFAULT '{}'::text[] NOT NULL,
	"schedule_at" timestamp with time zone,
	"schedule_state" text,
	"schedule_before" text,
	"revision" integer DEFAULT 0 NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "modules_id_valid" CHECK ("modules"."id" ~ '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$' AND char_length("modules"."id") <= 64),
	CONSTRAINT "modules_state_valid" CHECK ("modules"."state" in ('enabled', 'disabled', 'maintenance', 'scheduled')),
	CONSTRAINT "modules_schedule_shape" CHECK ((
        "modules"."state" = 'scheduled'
        AND "modules"."schedule_at" IS NOT NULL
        AND "modules"."schedule_state" in ('enabled', 'disabled', 'maintenance')
        AND ("modules"."schedule_before" IS NULL OR "modules"."schedule_before" in ('enabled', 'disabled', 'maintenance'))
      ) OR (
        "modules"."state" <> 'scheduled'
        AND "modules"."schedule_at" IS NULL
        AND "modules"."schedule_state" IS NULL
        AND "modules"."schedule_before" IS NULL
      )),
	CONSTRAINT "modules_revision_bounded" CHECK ("modules"."revision" >= 0 AND "modules"."revision" <= 2147483647)
);
--> statement-breakpoint
ALTER TABLE "modules" ADD CONSTRAINT "modules_updated_by_admin_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "modules_state_idx" ON "modules" USING btree ("state");--> statement-breakpoint
CREATE INDEX "modules_schedule_idx" ON "modules" USING btree ("state","schedule_at");--> statement-breakpoint
INSERT INTO "modules" ("id", "state", "dependencies") VALUES
  ('core', 'enabled', ARRAY[]::text[]),
  ('projects', 'enabled', ARRAY['core']::text[]),
  ('docs', 'enabled', ARRAY['core']::text[]),
  ('changelog', 'enabled', ARRAY['core']::text[])
ON CONFLICT ("id") DO NOTHING;--> statement-breakpoint
REVOKE ALL ON TABLE "modules" FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON TABLE "modules" FROM "api_public", "api_admin", "worker";--> statement-breakpoint
GRANT SELECT ("id", "state", "dependencies", "schedule_at", "schedule_state", "schedule_before", "revision") ON TABLE "modules" TO "api_public";--> statement-breakpoint
GRANT SELECT ON TABLE "modules" TO "api_admin", "worker";--> statement-breakpoint
GRANT UPDATE ("state", "schedule_at", "schedule_state", "schedule_before", "revision", "updated_by", "updated_at") ON TABLE "modules" TO "api_admin";