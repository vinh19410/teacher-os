CREATE TABLE `grading_feedback_audio_draft` (
	`attempt_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`action` text NOT NULL,
	`audio_key` text,
	`audio_type` text,
	`audio_size` integer,
	`duration_sec` integer,
	`uploaded_at` integer,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_by` text NOT NULL,
	FOREIGN KEY (`attempt_id`) REFERENCES `quiz_attempt`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "grading_feedback_audio_draft_action_ck" CHECK(("grading_feedback_audio_draft"."action" = 'replace' AND "grading_feedback_audio_draft"."audio_key" IS NOT NULL AND "grading_feedback_audio_draft"."audio_type" IS NOT NULL AND "grading_feedback_audio_draft"."audio_size" IS NOT NULL AND "grading_feedback_audio_draft"."uploaded_at" IS NOT NULL) OR ("grading_feedback_audio_draft"."action" = 'delete' AND "grading_feedback_audio_draft"."audio_key" IS NULL AND "grading_feedback_audio_draft"."audio_type" IS NULL AND "grading_feedback_audio_draft"."audio_size" IS NULL AND "grading_feedback_audio_draft"."duration_sec" IS NULL AND "grading_feedback_audio_draft"."uploaded_at" IS NULL))
);
--> statement-breakpoint
CREATE INDEX `grading_feedback_audio_draft_org_idx` ON `grading_feedback_audio_draft` (`org_id`);--> statement-breakpoint
ALTER TABLE `quiz_attempt` ADD `feedback_audio_key` text;--> statement-breakpoint
ALTER TABLE `quiz_attempt` ADD `feedback_audio_type` text;--> statement-breakpoint
ALTER TABLE `quiz_attempt` ADD `feedback_audio_size` integer;--> statement-breakpoint
ALTER TABLE `quiz_attempt` ADD `feedback_audio_duration_sec` integer;--> statement-breakpoint
ALTER TABLE `quiz_attempt` ADD `feedback_audio_uploaded_at` integer;