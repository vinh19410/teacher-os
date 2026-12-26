CREATE TABLE `center` (
	`org_id` text PRIMARY KEY NOT NULL,
	`display_name` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`is_default_intake` integer DEFAULT false NOT NULL,
	`portal_enabled` integer DEFAULT false NOT NULL,
	`created_by` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "center_status_ck" CHECK("center"."status" IN ('active', 'inactive'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `center_default_intake_uq` ON `center` (`is_default_intake`) WHERE is_default_intake = 1;--> statement-breakpoint
CREATE TABLE `membership_suspension` (
	`id` text PRIMARY KEY NOT NULL,
	`membership_id` text NOT NULL,
	`user_id` text NOT NULL,
	`org_id` text NOT NULL,
	`role` text NOT NULL,
	`member_created_at` integer NOT NULL,
	`holding_org_id` text NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`suspended_by` text,
	`suspended_at` integer NOT NULL,
	`restored_by` text,
	`restored_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`suspended_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`restored_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `membership_suspension_active_uq` ON `membership_suspension` (`membership_id`) WHERE restored_at IS NULL;--> statement-breakpoint
CREATE INDEX `membership_suspension_user_idx` ON `membership_suspension` (`user_id`);--> statement-breakpoint
CREATE INDEX `membership_suspension_org_idx` ON `membership_suspension` (`org_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `membership_suspension_holding_uq` ON `membership_suspension` (`holding_org_id`);--> statement-breakpoint
CREATE TABLE `staff_invitation` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`token_hash` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`expires_at` integer NOT NULL,
	`invited_by` text,
	`accepted_by` text,
	`acceptance_id` text,
	`accepted_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`last_sent_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `center`(`org_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`invited_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`accepted_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "staff_invitation_role_ck" CHECK("staff_invitation"."role" IN ('owner', 'class_teacher')),
	CONSTRAINT "staff_invitation_status_ck" CHECK("staff_invitation"."status" IN ('pending', 'accepted', 'revoked')),
	CONSTRAINT "staff_invitation_email_ck" CHECK("staff_invitation"."email" = lower(trim("staff_invitation"."email")))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `staff_invitation_token_hash_uq` ON `staff_invitation` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `staff_invitation_org_email_pending_uq` ON `staff_invitation` (`org_id`,`email`) WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX `staff_invitation_email_idx` ON `staff_invitation` (`email`);