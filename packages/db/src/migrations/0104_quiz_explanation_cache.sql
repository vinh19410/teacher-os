CREATE TABLE `quiz_explanation_cache` (
	`id` text PRIMARY KEY NOT NULL,
	`scope_key` text NOT NULL,
	`content_hash` text NOT NULL,
	`status` text DEFAULT 'processing' NOT NULL,
	`model` text DEFAULT '' NOT NULL,
	`openai_response_id` text,
	`explanations_json` text,
	`error_code` text,
	`started_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`completed_at` integer,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quiz_explanation_cache_scope_hash_uq` ON `quiz_explanation_cache` (`scope_key`,`content_hash`);--> statement-breakpoint
CREATE INDEX `quiz_explanation_cache_status_idx` ON `quiz_explanation_cache` (`status`);