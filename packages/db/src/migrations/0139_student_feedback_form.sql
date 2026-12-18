CREATE TABLE `feedback_dispatch` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`form_id` text NOT NULL,
	`student_id` text NOT NULL,
	`class_id` text,
	`enrollment_id` text,
	`source` text NOT NULL,
	`trigger_rule_id` text,
	`manual_batch_id` text,
	`auto_dedupe_key` text,
	`manual_dedupe_key` text,
	`trigger_context_json` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`snoozed_session_id` text,
	`snoozed_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`submitted_at` integer,
	`dismissed_at` integer,
	`cancelled_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`form_id`) REFERENCES `feedback_form`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`student_id`) REFERENCES `student`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`class_id`) REFERENCES `class`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`enrollment_id`) REFERENCES `enrollment`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`trigger_rule_id`) REFERENCES `feedback_trigger_rule`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`manual_batch_id`) REFERENCES `feedback_manual_batch`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "feedback_dispatch_source_ck" CHECK(("feedback_dispatch"."source" = 'auto' AND "feedback_dispatch"."auto_dedupe_key" IS NOT NULL AND "feedback_dispatch"."manual_dedupe_key" IS NULL) OR ("feedback_dispatch"."source" = 'manual' AND "feedback_dispatch"."manual_dedupe_key" IS NOT NULL AND "feedback_dispatch"."auto_dedupe_key" IS NULL)),
	CONSTRAINT "feedback_dispatch_status_ck" CHECK(("feedback_dispatch"."status" = 'pending' AND "feedback_dispatch"."submitted_at" IS NULL AND "feedback_dispatch"."dismissed_at" IS NULL AND "feedback_dispatch"."cancelled_at" IS NULL) OR ("feedback_dispatch"."status" = 'submitted' AND "feedback_dispatch"."submitted_at" IS NOT NULL AND "feedback_dispatch"."dismissed_at" IS NULL AND "feedback_dispatch"."cancelled_at" IS NULL) OR ("feedback_dispatch"."status" = 'dismissed' AND "feedback_dispatch"."dismissed_at" IS NOT NULL AND "feedback_dispatch"."submitted_at" IS NULL AND "feedback_dispatch"."cancelled_at" IS NULL) OR ("feedback_dispatch"."status" = 'cancelled' AND "feedback_dispatch"."cancelled_at" IS NOT NULL AND "feedback_dispatch"."submitted_at" IS NULL AND "feedback_dispatch"."dismissed_at" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `feedback_dispatch_auto_dedupe_uq` ON `feedback_dispatch` (`auto_dedupe_key`) WHERE "feedback_dispatch"."auto_dedupe_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `feedback_dispatch_pending_manual_uq` ON `feedback_dispatch` (`org_id`,`manual_dedupe_key`) WHERE "feedback_dispatch"."status" = 'pending' AND "feedback_dispatch"."manual_dedupe_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `feedback_dispatch_student_pending_idx` ON `feedback_dispatch` (`org_id`,`student_id`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `feedback_dispatch_form_status_idx` ON `feedback_dispatch` (`form_id`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `feedback_dispatch_batch_idx` ON `feedback_dispatch` (`manual_batch_id`,`status`);--> statement-breakpoint
CREATE INDEX `feedback_dispatch_rule_idx` ON `feedback_dispatch` (`trigger_rule_id`,`status`);--> statement-breakpoint
CREATE INDEX `feedback_dispatch_org_class_idx` ON `feedback_dispatch` (`org_id`,`class_id`,`status`);--> statement-breakpoint
CREATE TABLE `feedback_form` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`allow_skip` integer DEFAULT true NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`question_count` integer DEFAULT 0 NOT NULL,
	`created_by_user_id` text NOT NULL,
	`created_by_email` text NOT NULL,
	`updated_by_user_id` text NOT NULL,
	`updated_by_email` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "feedback_form_status_ck" CHECK("feedback_form"."status" IN ('draft', 'active', 'archived')),
	CONSTRAINT "feedback_form_version_ck" CHECK("feedback_form"."version" >= 1 AND "feedback_form"."question_count" >= 0)
);
--> statement-breakpoint
CREATE INDEX `feedback_form_status_updated_idx` ON `feedback_form` (`status`,`updated_at`,`id`);--> statement-breakpoint
CREATE INDEX `feedback_form_org_status_idx` ON `feedback_form` (`org_id`,`status`,`updated_at`);--> statement-breakpoint
CREATE TABLE `feedback_manual_batch` (
	`id` text PRIMARY KEY NOT NULL,
	`form_id` text NOT NULL,
	`org_id` text,
	`target_type` text NOT NULL,
	`class_id` text,
	`target_class_ids_json` text,
	`note` text DEFAULT '' NOT NULL,
	`targeted_count` integer DEFAULT 0 NOT NULL,
	`created_count` integer DEFAULT 0 NOT NULL,
	`skipped_existing_count` integer DEFAULT 0 NOT NULL,
	`triggered_by_user_id` text NOT NULL,
	`triggered_by_email` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`form_id`) REFERENCES `feedback_form`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`class_id`) REFERENCES `class`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "feedback_manual_batch_target_ck" CHECK(("feedback_manual_batch"."target_type" = 'class' AND "feedback_manual_batch"."target_class_ids_json" IS NOT NULL) OR ("feedback_manual_batch"."target_type" = 'students'))
);
--> statement-breakpoint
CREATE INDEX `feedback_manual_batch_form_created_idx` ON `feedback_manual_batch` (`form_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `feedback_manual_batch_created_idx` ON `feedback_manual_batch` (`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `feedback_manual_batch_org_created_idx` ON `feedback_manual_batch` (`org_id`,`created_at`,`id`);--> statement-breakpoint
CREATE TABLE `feedback_question` (
	`id` text PRIMARY KEY NOT NULL,
	`form_id` text NOT NULL,
	`position` integer NOT NULL,
	`type` text NOT NULL,
	`label` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`required` integer DEFAULT true NOT NULL,
	`options_json` text,
	`config_json` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`form_id`) REFERENCES `feedback_form`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "feedback_question_type_ck" CHECK("feedback_question"."type" IN ('single_choice', 'multiple_choice', 'rating', 'textarea')),
	CONSTRAINT "feedback_question_position_ck" CHECK("feedback_question"."position" >= 0)
);
--> statement-breakpoint
CREATE INDEX `feedback_question_form_pos_idx` ON `feedback_question` (`form_id`,`position`,`id`);--> statement-breakpoint
CREATE TABLE `feedback_response` (
	`id` text PRIMARY KEY NOT NULL,
	`dispatch_id` text NOT NULL,
	`org_id` text NOT NULL,
	`form_id` text NOT NULL,
	`form_version` integer NOT NULL,
	`student_id` text NOT NULL,
	`class_id` text,
	`enrollment_id` text,
	`source` text NOT NULL,
	`form_snapshot_json` text NOT NULL,
	`answers_json` text NOT NULL,
	`submitted_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`dispatch_id`) REFERENCES `feedback_dispatch`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`form_id`) REFERENCES `feedback_form`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`student_id`) REFERENCES `student`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`class_id`) REFERENCES `class`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`enrollment_id`) REFERENCES `enrollment`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `feedback_response_dispatch_uq` ON `feedback_response` (`dispatch_id`);--> statement-breakpoint
CREATE INDEX `feedback_response_form_submitted_idx` ON `feedback_response` (`form_id`,`submitted_at`,`id`);--> statement-breakpoint
CREATE INDEX `feedback_response_form_org_class_idx` ON `feedback_response` (`form_id`,`org_id`,`class_id`,`submitted_at`);--> statement-breakpoint
CREATE INDEX `feedback_response_student_idx` ON `feedback_response` (`org_id`,`student_id`,`submitted_at`);--> statement-breakpoint
CREATE TABLE `feedback_response_answer` (
	`id` text PRIMARY KEY NOT NULL,
	`response_id` text NOT NULL,
	`org_id` text NOT NULL,
	`form_id` text NOT NULL,
	`question_id` text NOT NULL,
	`question_type` text NOT NULL,
	`question_label_snapshot` text NOT NULL,
	`rating_value` integer,
	`single_option_id` text,
	`single_option_label_snapshot` text,
	`selected_options_json` text,
	`text_value` text,
	`submitted_at` integer NOT NULL,
	FOREIGN KEY (`response_id`) REFERENCES `feedback_response`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`form_id`) REFERENCES `feedback_form`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "feedback_response_answer_type_ck" CHECK(("feedback_response_answer"."question_type" = 'rating' AND "feedback_response_answer"."rating_value" BETWEEN 1 AND 5 AND "feedback_response_answer"."single_option_id" IS NULL AND "feedback_response_answer"."selected_options_json" IS NULL AND "feedback_response_answer"."text_value" IS NULL) OR ("feedback_response_answer"."question_type" = 'single_choice' AND "feedback_response_answer"."single_option_id" IS NOT NULL AND "feedback_response_answer"."rating_value" IS NULL AND "feedback_response_answer"."selected_options_json" IS NULL AND "feedback_response_answer"."text_value" IS NULL) OR ("feedback_response_answer"."question_type" = 'multiple_choice' AND "feedback_response_answer"."selected_options_json" IS NOT NULL AND "feedback_response_answer"."rating_value" IS NULL AND "feedback_response_answer"."single_option_id" IS NULL AND "feedback_response_answer"."text_value" IS NULL) OR ("feedback_response_answer"."question_type" = 'textarea' AND "feedback_response_answer"."text_value" IS NOT NULL AND "feedback_response_answer"."rating_value" IS NULL AND "feedback_response_answer"."single_option_id" IS NULL AND "feedback_response_answer"."selected_options_json" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `feedback_response_answer_response_question_uq` ON `feedback_response_answer` (`response_id`,`question_id`);--> statement-breakpoint
CREATE INDEX `feedback_response_answer_form_q_rating_idx` ON `feedback_response_answer` (`form_id`,`question_id`,`rating_value`);--> statement-breakpoint
CREATE INDEX `feedback_response_answer_form_q_opt_idx` ON `feedback_response_answer` (`form_id`,`question_id`,`single_option_id`);--> statement-breakpoint
CREATE INDEX `feedback_response_answer_form_type_q_idx` ON `feedback_response_answer` (`form_id`,`question_type`,`question_id`,`submitted_at`);--> statement-breakpoint
CREATE TABLE `feedback_trigger_rule` (
	`id` text PRIMARY KEY NOT NULL,
	`form_id` text NOT NULL,
	`trigger_type` text NOT NULL,
	`milestone_session_number` integer,
	`scope` text NOT NULL,
	`org_id` text,
	`class_id` text,
	`class_type` text,
	`uniqueness_key` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`effective_from` integer NOT NULL,
	`created_by_user_id` text NOT NULL,
	`created_by_email` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`form_id`) REFERENCES `feedback_form`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`class_id`) REFERENCES `class`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "feedback_trigger_rule_type_ck" CHECK(("feedback_trigger_rule"."trigger_type" = 'session_milestone' AND "feedback_trigger_rule"."milestone_session_number" IS NOT NULL AND "feedback_trigger_rule"."milestone_session_number" >= 1 AND "feedback_trigger_rule"."milestone_session_number" <= 200) OR ("feedback_trigger_rule"."trigger_type" = 'course_end' AND "feedback_trigger_rule"."milestone_session_number" IS NULL)),
	CONSTRAINT "feedback_trigger_rule_scope_ck" CHECK(("feedback_trigger_rule"."scope" = 'global' AND "feedback_trigger_rule"."org_id" IS NULL AND "feedback_trigger_rule"."class_id" IS NULL) OR ("feedback_trigger_rule"."scope" = 'org' AND "feedback_trigger_rule"."org_id" IS NOT NULL AND "feedback_trigger_rule"."class_id" IS NULL) OR ("feedback_trigger_rule"."scope" = 'class' AND "feedback_trigger_rule"."org_id" IS NOT NULL AND "feedback_trigger_rule"."class_id" IS NOT NULL)),
	CONSTRAINT "feedback_trigger_rule_class_type_ck" CHECK("feedback_trigger_rule"."class_type" IS NULL OR ("feedback_trigger_rule"."class_type" IN ('ielts', 'communication') AND "feedback_trigger_rule"."scope" IN ('global', 'org') AND "feedback_trigger_rule"."class_id" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `feedback_trigger_rule_uniqueness_uq` ON `feedback_trigger_rule` (`uniqueness_key`);--> statement-breakpoint
CREATE INDEX `feedback_trigger_rule_form_idx` ON `feedback_trigger_rule` (`form_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `feedback_trigger_rule_active_scope_idx` ON `feedback_trigger_rule` (`enabled`,`scope`,`org_id`,`class_id`);--> statement-breakpoint
ALTER TABLE `lesson` ADD `completed_at` integer;