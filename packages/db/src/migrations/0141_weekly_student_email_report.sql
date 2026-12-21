CREATE TABLE `weekly_student_report_config` (
	`org_id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`recipient_email` text,
	`send_hour_vn` integer DEFAULT 18 NOT NULL,
	`send_minute_vn` integer DEFAULT 0 NOT NULL,
	`delivery_mode` text DEFAULT 'digest' NOT NULL,
	`last_manual_send_at` integer,
	`updated_by_user_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "weekly_student_report_config_hour_ck" CHECK("weekly_student_report_config"."send_hour_vn" >= 0 AND "weekly_student_report_config"."send_hour_vn" <= 23),
	CONSTRAINT "weekly_student_report_config_minute_ck" CHECK("weekly_student_report_config"."send_minute_vn" IN (0, 10, 20, 30, 40, 50)),
	CONSTRAINT "weekly_student_report_config_mode_ck" CHECK("weekly_student_report_config"."delivery_mode" IN ('digest', 'by_class'))
);
--> statement-breakpoint
CREATE INDEX `weekly_student_report_config_schedule_idx` ON `weekly_student_report_config` (`enabled`,`send_hour_vn`,`send_minute_vn`);
--> statement-breakpoint
CREATE TABLE `weekly_student_report_run` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`trigger_source` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`week_start_iso` text NOT NULL,
	`week_end_iso` text NOT NULL,
	`period_start_at` integer NOT NULL,
	`period_end_at` integer NOT NULL,
	`recipient_email` text DEFAULT '' NOT NULL,
	`delivery_mode` text DEFAULT 'digest' NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`student_count` integer DEFAULT 0 NOT NULL,
	`attention_count` integer DEFAULT 0 NOT NULL,
	`batch_count` integer DEFAULT 0 NOT NULL,
	`batches_sent` integer DEFAULT 0 NOT NULL,
	`batches_json` text DEFAULT '[]' NOT NULL,
	`summary_json` text DEFAULT '{}' NOT NULL,
	`retry_count` integer DEFAULT 0 NOT NULL,
	`retry_epoch` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`triggered_by_user_id` text,
	`started_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`sent_at` integer,
	`finished_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`triggered_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "weekly_student_report_run_source_ck" CHECK("weekly_student_report_run"."trigger_source" IN ('cron', 'manual')),
	CONSTRAINT "weekly_student_report_run_mode_ck" CHECK("weekly_student_report_run"."delivery_mode" IN ('digest', 'by_class')),
	CONSTRAINT "weekly_student_report_run_status_ck" CHECK("weekly_student_report_run"."status" IN ('running', 'sent', 'partial_failed', 'failed', 'skipped')),
	CONSTRAINT "weekly_student_report_run_counts_ck" CHECK("weekly_student_report_run"."student_count" >= 0 AND "weekly_student_report_run"."attention_count" >= 0 AND "weekly_student_report_run"."batch_count" >= 0 AND "weekly_student_report_run"."batches_sent" >= 0 AND "weekly_student_report_run"."batches_sent" <= "weekly_student_report_run"."batch_count" AND "weekly_student_report_run"."retry_count" >= 0 AND "weekly_student_report_run"."retry_epoch" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `weekly_student_report_run_org_idem_uq` ON `weekly_student_report_run` (`org_id`,`idempotency_key`);
--> statement-breakpoint
CREATE INDEX `weekly_student_report_run_org_created_idx` ON `weekly_student_report_run` (`org_id`,`created_at`,`id`);
--> statement-breakpoint
CREATE INDEX `weekly_student_report_run_org_week_idx` ON `weekly_student_report_run` (`org_id`,`week_start_iso`,`trigger_source`,`status`);
--> statement-breakpoint
CREATE INDEX `weekly_student_report_run_status_updated_idx` ON `weekly_student_report_run` (`status`,`updated_at`);
