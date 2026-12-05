CREATE TABLE "schema_metadata" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
REVOKE ALL ON TABLE "schema_metadata" FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON TABLE "schema_metadata" FROM "api_public", "api_admin", "worker";
--> statement-breakpoint
GRANT SELECT ON TABLE "schema_metadata" TO "api_public", "api_admin", "worker";
