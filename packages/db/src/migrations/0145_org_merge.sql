CREATE TABLE `org_merge_batch` (
	`id` text PRIMARY KEY NOT NULL,
	`source_org_id` text NOT NULL,
	`target_org_id` text NOT NULL,
	`teacher_user_id` text NOT NULL,
	`status` text DEFAULT 'planned' NOT NULL,
	`options_json` text DEFAULT '{}' NOT NULL,
	`counts_json` text DEFAULT '{}' NOT NULL,
	`check_id` text,
	`checked_at` integer,
	`check_json` text,
	`created_by` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`applied_at` integer,
	`settle_from` integer,
	`verified_at` integer,
	`rolled_back_at` integer,
	`last_failure_json` text,
	`released_at` integer,
	`released_by` text,
	`release_json` text,
	FOREIGN KEY (`source_org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`target_org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`teacher_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`released_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "org_merge_batch_status_ck" CHECK("org_merge_batch"."status" IN ('planned', 'applied', 'verified', 'rolled_back', 'cancelled')),
	CONSTRAINT "org_merge_batch_distinct_orgs_ck" CHECK("org_merge_batch"."source_org_id" <> "org_merge_batch"."target_org_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `org_merge_batch_open_source_uq` ON `org_merge_batch` (`source_org_id`) WHERE status IN ('planned', 'applied', 'verified');--> statement-breakpoint
CREATE INDEX `org_merge_batch_target_status_idx` ON `org_merge_batch` (`target_org_id`,`status`);--> statement-breakpoint
CREATE TABLE `org_merge_ledger` (
	`batch_id` text NOT NULL,
	`table_name` text NOT NULL,
	`row_id` text NOT NULL,
	`field` text DEFAULT '' NOT NULL,
	`action` text DEFAULT 'update' NOT NULL,
	`old_value` text,
	`new_value` text,
	PRIMARY KEY(`batch_id`, `table_name`, `row_id`, `field`),
	FOREIGN KEY (`batch_id`) REFERENCES `org_merge_batch`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "org_merge_ledger_action_ck" CHECK("org_merge_ledger"."action" IN ('update', 'insert'))
);
--> statement-breakpoint
CREATE TABLE `user_write_lock` (
	`user_id` text PRIMARY KEY NOT NULL,
	`batch_id` text NOT NULL,
	`locked_by` text,
	`locked_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`batch_id`) REFERENCES `org_merge_batch`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`locked_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `user_write_lock_batch_idx` ON `user_write_lock` (`batch_id`);--> statement-breakpoint
CREATE INDEX `assignment_prompt_audio_key_idx` ON `assignment_prompt` (`audio_key`) WHERE "assignment_prompt"."audio_key" IS NOT NULL;