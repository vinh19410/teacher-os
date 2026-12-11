ALTER TABLE `placement_test_submission` ADD `draft_json` text;--> statement-breakpoint
ALTER TABLE `placement_test_submission` ADD `draft_version` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `placement_test_submission` ADD `draft_updated_at` integer;--> statement-breakpoint
ALTER TABLE `placement_test_submission` ADD `draft_updated_by` text;