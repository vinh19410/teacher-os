CREATE TABLE `teacher_notification` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`event_type` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`link_path` text DEFAULT '' NOT NULL,
	`ref_type` text DEFAULT '' NOT NULL,
	`ref_id` text DEFAULT '' NOT NULL,
	`student_id` text,
	`dot` text DEFAULT 'accent' NOT NULL,
	`read_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`student_id`) REFERENCES `student`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `teacher_notification_org_idempotency_key` ON `teacher_notification` (`org_id`,`idempotency_key`);--> statement-breakpoint
CREATE INDEX `teacher_notification_org_created_idx` ON `teacher_notification` (`org_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `teacher_notification_org_read_created_idx` ON `teacher_notification` (`org_id`,`read_at`,`created_at`);