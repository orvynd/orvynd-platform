CREATE TABLE "admin_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_by" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_invitations_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "admin_role_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"role_id" text NOT NULL,
	"scope_type" text DEFAULT 'global' NOT NULL,
	"scope_id" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_role_assignments_scope_type_valid" CHECK ("admin_role_assignments"."scope_type" ~ '^[a-z][a-z0-9_-]{0,31}$'),
	CONSTRAINT "admin_role_assignments_scope_shape" CHECK ((("admin_role_assignments"."scope_type" = 'global' AND "admin_role_assignments"."scope_id" = '') OR ("admin_role_assignments"."scope_type" <> 'global' AND "admin_role_assignments"."scope_id" <> '')))
);
--> statement-breakpoint
CREATE TABLE "permissions" (
	"id" text PRIMARY KEY NOT NULL,
	"description" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "permissions_id_valid" CHECK ("permissions"."id" ~ '^[a-z][a-z0-9:_-]{1,63}$')
);
--> statement-breakpoint
CREATE TABLE "role_permissions" (
	"role_id" text NOT NULL,
	"permission_id" text NOT NULL,
	CONSTRAINT "role_permissions_role_id_permission_id_pk" PRIMARY KEY("role_id","permission_id")
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"id" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"optional" boolean DEFAULT false NOT NULL,
	"launch_enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "roles_id_valid" CHECK ("roles"."id" ~ '^[a-z][a-z0-9_]{1,31}$'),
	CONSTRAINT "roles_launch_optional_consistent" CHECK (NOT ("roles"."optional" AND "roles"."launch_enabled"))
);
--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "account_type" text DEFAULT 'human' NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_invitations" ADD CONSTRAINT "admin_invitations_user_id_admin_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."admin_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_invitations" ADD CONSTRAINT "admin_invitations_created_by_admin_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_role_assignments" ADD CONSTRAINT "admin_role_assignments_user_id_admin_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."admin_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_role_assignments" ADD CONSTRAINT "admin_role_assignments_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_role_assignments" ADD CONSTRAINT "admin_role_assignments_created_by_admin_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_permissions_id_fk" FOREIGN KEY ("permission_id") REFERENCES "public"."permissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_invitations_user_idx" ON "admin_invitations" USING btree ("user_id","used_at");--> statement-breakpoint
CREATE INDEX "admin_invitations_expiry_idx" ON "admin_invitations" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "admin_role_assignments_unique" ON "admin_role_assignments" USING btree ("user_id","role_id","scope_type","scope_id");--> statement-breakpoint
CREATE INDEX "admin_role_assignments_user_idx" ON "admin_role_assignments" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "admin_users" ADD CONSTRAINT "admin_users_account_type_valid" CHECK ("admin_users"."account_type" in ('human', 'service'));
--> statement-breakpoint
REVOKE ALL ON TABLE "roles", "permissions", "role_permissions", "admin_role_assignments", "admin_invitations" FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON TABLE "roles", "permissions", "role_permissions", "admin_role_assignments", "admin_invitations" FROM "api_public", "api_admin", "worker";
--> statement-breakpoint
GRANT SELECT ON TABLE "roles", "permissions", "role_permissions" TO "api_admin";
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "admin_role_assignments", "admin_invitations" TO "api_admin";
--> statement-breakpoint


-- RBAC catalog is code-reviewed and parity-tested against @orvynd/core.
INSERT INTO permissions (id, description) VALUES
  ('content:read', 'content:read'),
  ('content:write', 'content:write'),
  ('content:publish', 'content:publish'),
  ('content:moderate', 'content:moderate'),
  ('content:permanent_delete', 'content:permanent_delete'),
  ('release:publish', 'release:publish'),
  ('release:yank', 'release:yank'),
  ('release:permanent_delete', 'release:permanent_delete'),
  ('support:read', 'support:read'),
  ('support:respond', 'support:respond'),
  ('admin:users:read', 'admin:users:read'),
  ('admin:users:manage', 'admin:users:manage'),
  ('admin:roles:read', 'admin:roles:read'),
  ('admin:roles:manage', 'admin:roles:manage'),
  ('admin:security:manage', 'admin:security:manage'),
  ('admin:modules:read', 'admin:modules:read'),
  ('admin:modules:manage', 'admin:modules:manage'),
  ('admin:jobs:read', 'admin:jobs:read'),
  ('admin:jobs:replay', 'admin:jobs:replay'),
  ('audit:read', 'audit:read'),
  ('audit:retention:manage', 'audit:retention:manage'),
  ('backup:restore', 'backup:restore');
--> statement-breakpoint
INSERT INTO roles (id, label, optional, launch_enabled) VALUES
  ('owner', 'Owner', false, true),
  ('admin', 'Admin', false, true),
  ('editor', 'Editor', false, true),
  ('release_manager', 'Release Manager', false, true),
  ('viewer', 'Viewer', false, true),
  ('moderator', 'Moderator', true, false),
  ('support', 'Support', true, false);
--> statement-breakpoint
INSERT INTO role_permissions (role_id, permission_id) VALUES
  ('owner', 'content:read'),
  ('owner', 'content:write'),
  ('owner', 'content:publish'),
  ('owner', 'content:moderate'),
  ('owner', 'content:permanent_delete'),
  ('owner', 'release:publish'),
  ('owner', 'release:yank'),
  ('owner', 'release:permanent_delete'),
  ('owner', 'support:read'),
  ('owner', 'support:respond'),
  ('owner', 'admin:users:read'),
  ('owner', 'admin:users:manage'),
  ('owner', 'admin:roles:read'),
  ('owner', 'admin:roles:manage'),
  ('owner', 'admin:security:manage'),
  ('owner', 'admin:modules:read'),
  ('owner', 'admin:modules:manage'),
  ('owner', 'admin:jobs:read'),
  ('owner', 'admin:jobs:replay'),
  ('owner', 'audit:read'),
  ('owner', 'audit:retention:manage'),
  ('owner', 'backup:restore'),
  ('admin', 'content:read'),
  ('admin', 'content:write'),
  ('admin', 'content:publish'),
  ('admin', 'content:moderate'),
  ('admin', 'content:permanent_delete'),
  ('admin', 'release:publish'),
  ('admin', 'release:yank'),
  ('admin', 'release:permanent_delete'),
  ('admin', 'support:read'),
  ('admin', 'support:respond'),
  ('admin', 'admin:users:read'),
  ('admin', 'admin:roles:read'),
  ('admin', 'admin:modules:read'),
  ('admin', 'admin:modules:manage'),
  ('admin', 'admin:jobs:read'),
  ('admin', 'admin:jobs:replay'),
  ('admin', 'audit:read'),
  ('editor', 'content:read'),
  ('editor', 'content:write'),
  ('editor', 'admin:modules:read'),
  ('editor', 'admin:jobs:read'),
  ('release_manager', 'content:read'),
  ('release_manager', 'release:publish'),
  ('release_manager', 'release:yank'),
  ('release_manager', 'admin:modules:read'),
  ('release_manager', 'admin:jobs:read'),
  ('viewer', 'content:read'),
  ('viewer', 'admin:modules:read'),
  ('viewer', 'admin:jobs:read'),
  ('viewer', 'audit:read'),
  ('moderator', 'content:read'),
  ('moderator', 'content:moderate'),
  ('support', 'support:read'),
  ('support', 'support:respond');
--> statement-breakpoint
INSERT INTO "admin_role_assignments" ("user_id", "role_id")
SELECT "id", 'owner' FROM "admin_users"
WHERE "account_type" = 'human'
ORDER BY "created_at", "id"
LIMIT 1
ON CONFLICT DO NOTHING;