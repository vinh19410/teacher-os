CREATE TABLE `zoom_account` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`account_id` text NOT NULL,
	`client_id` text NOT NULL,
	`client_secret_encrypted` text NOT NULL,
	`client_secret_hint` text DEFAULT '' NOT NULL,
	`host_user` text DEFAULT 'me' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`cooldown_until` integer,
	`last_error` text,
	`last_error_code` text,
	`last_error_at` integer,
	`last_used_at` integer,
	`last_verified_at` integer,
	`zoom_license_type` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `zoom_account_account_client_uq` ON `zoom_account` (`account_id`,`client_id`);--> statement-breakpoint
CREATE INDEX `zoom_account_enabled_cooldown_idx` ON `zoom_account` (`enabled`,`cooldown_until`,`last_used_at`);--> statement-breakpoint
ALTER TABLE `class_session_meeting` ADD `zoom_account_id` text REFERENCES `zoom_account`(`id`) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `class_session_meeting` ADD `scheduled_start_ms` integer;--> statement-breakpoint
ALTER TABLE `class_session_meeting` ADD `scheduled_end_ms` integer;--> statement-breakpoint
CREATE INDEX `class_session_meeting_zoom_account_window_idx` ON `class_session_meeting` (`zoom_account_id`,`scheduled_start_ms`,`scheduled_end_ms`);