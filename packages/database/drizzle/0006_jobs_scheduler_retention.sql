CREATE TABLE "job_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"worker_id" text NOT NULL,
	"fencing_token" bigint NOT NULL,
	"outcome" text NOT NULL,
	"error_code" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"duration_ms" integer,
	CONSTRAINT "job_attempts_outcome_valid" CHECK ("job_attempts"."outcome" in ('running', 'succeeded', 'retry_scheduled', 'dead_lettered', 'skipped', 'lease_lost', 'lease_expired')),
	CONSTRAINT "job_attempts_bounds" CHECK ("job_attempts"."attempt" >= 1 AND "job_attempts"."fencing_token" >= 0 AND ("job_attempts"."duration_ms" IS NULL OR "job_attempts"."duration_ms" >= 0)),
	CONSTRAINT "job_attempts_error_code_valid" CHECK ("job_attempts"."error_code" IS NULL OR "job_attempts"."error_code" ~ '^[a-z][a-z0-9_.-]{1,63}$')
);
--> statement-breakpoint
CREATE TABLE "job_dead_letters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"error_code" text NOT NULL,
	"dead_lettered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"replay_state" text DEFAULT 'open' NOT NULL,
	"replay_count" integer DEFAULT 0 NOT NULL,
	"replayed_at" timestamp with time zone,
	"replayed_by" uuid,
	"replay_job_id" uuid,
	CONSTRAINT "job_dead_letters_job_id_unique" UNIQUE("job_id"),
	CONSTRAINT "job_dead_letters_reason_valid" CHECK ("job_dead_letters"."reason" in ('attempts_exhausted', 'non_retryable', 'invalid_payload', 'unsupported_type', 'lease_expired')),
	CONSTRAINT "job_dead_letters_replay_shape" CHECK ((
        "job_dead_letters"."replay_state" = 'open'
        AND "job_dead_letters"."replay_count" = 0
        AND "job_dead_letters"."replayed_at" IS NULL
        AND "job_dead_letters"."replayed_by" IS NULL
        AND "job_dead_letters"."replay_job_id" IS NULL
      ) OR (
        "job_dead_letters"."replay_state" = 'replayed'
        AND "job_dead_letters"."replay_count" = 1
        AND "job_dead_letters"."replayed_at" IS NOT NULL
        AND "job_dead_letters"."replay_job_id" IS NOT NULL
      )),
	CONSTRAINT "job_dead_letters_error_code_valid" CHECK ("job_dead_letters"."error_code" ~ '^[a-z][a-z0-9_.-]{1,63}$')
);
--> statement-breakpoint
CREATE TABLE "job_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"job_revision" integer NOT NULL,
	"dedupe_key" text NOT NULL,
	"payload" jsonb NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"publish_attempts" integer DEFAULT 0 NOT NULL,
	"lease_owner" text,
	"lease_expires_at" timestamp with time zone,
	"fencing_token" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"last_error_code" text,
	CONSTRAINT "job_outbox_state_valid" CHECK ("job_outbox"."state" in ('pending', 'publishing', 'published', 'cancelled')),
	CONSTRAINT "job_outbox_revision_nonnegative" CHECK ("job_outbox"."job_revision" >= 0 AND "job_outbox"."publish_attempts" >= 0),
	CONSTRAINT "job_outbox_payload_object_bounded" CHECK (jsonb_typeof("job_outbox"."payload") = 'object' AND pg_column_size("job_outbox"."payload") <= 8192),
	CONSTRAINT "job_outbox_lease_shape" CHECK ((
        "job_outbox"."state" = 'publishing'
        AND "job_outbox"."lease_owner" IS NOT NULL
        AND "job_outbox"."lease_expires_at" IS NOT NULL
      ) OR (
        "job_outbox"."state" <> 'publishing'
        AND "job_outbox"."lease_owner" IS NULL
        AND "job_outbox"."lease_expires_at" IS NULL
      )),
	CONSTRAINT "job_outbox_error_code_valid" CHECK ("job_outbox"."last_error_code" IS NULL OR "job_outbox"."last_error_code" ~ '^[a-z][a-z0-9_.-]{1,63}$')
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"payload_hash" text NOT NULL,
	"payload" jsonb NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 8 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"lease_owner" text,
	"lease_expires_at" timestamp with time zone,
	"fencing_token" bigint DEFAULT 0 NOT NULL,
	"module_id" text,
	"module_revision" integer,
	"replay_of_job_id" uuid,
	"result" jsonb,
	"last_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "jobs_state_valid" CHECK ("jobs"."state" in ('pending', 'leased', 'retry_wait', 'succeeded', 'dead_lettered', 'skipped')),
	CONSTRAINT "jobs_type_valid" CHECK ("jobs"."type" ~ '^[a-z][a-z0-9_.-]{2,63}$'),
	CONSTRAINT "jobs_idempotency_key_valid" CHECK ("jobs"."idempotency_key" ~ '^[A-Za-z0-9._:-]{8,200}$'),
	CONSTRAINT "jobs_payload_hash_valid" CHECK ("jobs"."payload_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "jobs_payload_object_bounded" CHECK (jsonb_typeof("jobs"."payload") = 'object' AND pg_column_size("jobs"."payload") <= 32768),
	CONSTRAINT "jobs_result_object_bounded" CHECK ("jobs"."result" IS NULL OR (jsonb_typeof("jobs"."result") = 'object' AND pg_column_size("jobs"."result") <= 16384)),
	CONSTRAINT "jobs_attempts_bounded" CHECK ("jobs"."attempt_count" >= 0 AND "jobs"."max_attempts" BETWEEN 1 AND 20 AND "jobs"."attempt_count" <= "jobs"."max_attempts"),
	CONSTRAINT "jobs_revision_fencing_nonnegative" CHECK ("jobs"."revision" >= 0 AND "jobs"."fencing_token" >= 0),
	CONSTRAINT "jobs_lease_shape" CHECK ((
        "jobs"."state" = 'leased'
        AND "jobs"."lease_owner" IS NOT NULL
        AND "jobs"."lease_expires_at" IS NOT NULL
      ) OR (
        "jobs"."state" <> 'leased'
        AND "jobs"."lease_owner" IS NULL
        AND "jobs"."lease_expires_at" IS NULL
      )),
	CONSTRAINT "jobs_module_shape" CHECK ((
        "jobs"."module_id" IS NULL
        AND "jobs"."module_revision" IS NULL
      ) OR (
        "jobs"."module_id" IS NOT NULL
        AND "jobs"."module_revision" IS NOT NULL
        AND "jobs"."module_revision" >= 0
      )),
	CONSTRAINT "jobs_error_code_valid" CHECK ("jobs"."last_error_code" IS NULL OR "jobs"."last_error_code" ~ '^[a-z][a-z0-9_.-]{1,63}$')
);
--> statement-breakpoint
CREATE TABLE "worker_leases" (
	"name" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"fencing_token" bigint NOT NULL,
	"acquired_at" timestamp with time zone DEFAULT now() NOT NULL,
	"renewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "worker_leases_name_valid" CHECK ("worker_leases"."name" ~ '^[a-z][a-z0-9_.-]{1,63}$'),
	CONSTRAINT "worker_leases_owner_bounded" CHECK (char_length("worker_leases"."owner_id") BETWEEN 1 AND 128),
	CONSTRAINT "worker_leases_fencing_positive" CHECK ("worker_leases"."fencing_token" >= 1)
);
--> statement-breakpoint
ALTER TABLE "job_attempts" ADD CONSTRAINT "job_attempts_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_dead_letters" ADD CONSTRAINT "job_dead_letters_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_dead_letters" ADD CONSTRAINT "job_dead_letters_replayed_by_admin_users_id_fk" FOREIGN KEY ("replayed_by") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_outbox" ADD CONSTRAINT "job_outbox_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_module_id_modules_id_fk" FOREIGN KEY ("module_id") REFERENCES "public"."modules"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "job_attempts_job_attempt_unique" ON "job_attempts" USING btree ("job_id","attempt");--> statement-breakpoint
CREATE INDEX "job_attempts_job_idx" ON "job_attempts" USING btree ("job_id","attempt");--> statement-breakpoint
CREATE INDEX "job_attempts_finished_idx" ON "job_attempts" USING btree ("finished_at");--> statement-breakpoint
CREATE INDEX "job_dead_letters_state_idx" ON "job_dead_letters" USING btree ("replay_state","dead_lettered_at","id");--> statement-breakpoint
CREATE INDEX "job_dead_letters_retention_idx" ON "job_dead_letters" USING btree ("dead_lettered_at");--> statement-breakpoint
CREATE UNIQUE INDEX "job_outbox_dedupe_unique" ON "job_outbox" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "job_outbox_pending_idx" ON "job_outbox" USING btree ("available_at","id") WHERE "job_outbox"."state" = 'pending';--> statement-breakpoint
CREATE INDEX "job_outbox_publishing_idx" ON "job_outbox" USING btree ("lease_expires_at") WHERE "job_outbox"."state" = 'publishing';--> statement-breakpoint
CREATE INDEX "job_outbox_job_revision_idx" ON "job_outbox" USING btree ("job_id","job_revision");--> statement-breakpoint
CREATE INDEX "job_outbox_retention_idx" ON "job_outbox" USING btree ("state","published_at");--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_type_idempotency_unique" ON "jobs" USING btree ("type","idempotency_key");--> statement-breakpoint
CREATE INDEX "jobs_dispatch_idx" ON "jobs" USING btree ("next_attempt_at","id") WHERE "jobs"."state" in ('pending', 'retry_wait');--> statement-breakpoint
CREATE INDEX "jobs_lease_expiry_idx" ON "jobs" USING btree ("lease_expires_at") WHERE "jobs"."state" = 'leased';--> statement-breakpoint
CREATE INDEX "jobs_module_revision_idx" ON "jobs" USING btree ("module_id","module_revision");--> statement-breakpoint
CREATE INDEX "jobs_retention_idx" ON "jobs" USING btree ("state","finished_at");--> statement-breakpoint
CREATE INDEX "jobs_created_id_idx" ON "jobs" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "worker_leases_expiry_idx" ON "worker_leases" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_replay_of_job_id_jobs_id_fk" FOREIGN KEY ("replay_of_job_id") REFERENCES "public"."jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
REVOKE ALL ON TABLE "jobs", "job_outbox", "job_attempts", "job_dead_letters", "worker_leases" FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON TABLE "jobs", "job_outbox", "job_attempts", "job_dead_letters", "worker_leases" FROM "api_public", "api_admin", "worker";--> statement-breakpoint
GRANT SELECT ON TABLE "jobs", "job_outbox", "job_attempts", "job_dead_letters" TO "api_admin";--> statement-breakpoint
GRANT INSERT ("type", "idempotency_key", "payload_hash", "payload", "max_attempts", "module_id", "module_revision", "replay_of_job_id") ON TABLE "jobs" TO "api_admin";--> statement-breakpoint
GRANT INSERT ("job_id", "job_revision", "dedupe_key", "payload") ON TABLE "job_outbox" TO "api_admin";--> statement-breakpoint
GRANT UPDATE ("replay_state", "replay_count", "replayed_at", "replayed_by", "replay_job_id") ON TABLE "job_dead_letters" TO "api_admin";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "jobs", "job_outbox", "job_attempts", "job_dead_letters", "worker_leases" TO "worker";