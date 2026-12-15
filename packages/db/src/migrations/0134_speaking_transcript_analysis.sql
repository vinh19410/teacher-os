CREATE TABLE `speaking_transcript_analysis` (
	`attempt_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`media_key` text NOT NULL,
	`status` text DEFAULT 'processing' NOT NULL,
	`transcript` text DEFAULT '' NOT NULL,
	`word_count` integer DEFAULT 0 NOT NULL,
	`grammar_issues_json` text,
	`idea_suggestions_json` text,
	`ai_response_id` text,
	`error_code` text,
	`transcribe_model` text DEFAULT '' NOT NULL,
	`analysis_model` text DEFAULT '' NOT NULL,
	`started_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`completed_at` integer,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`attempt_id`) REFERENCES `quiz_attempt`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `speaking_transcript_analysis_org_status_idx` ON `speaking_transcript_analysis` (`org_id`,`status`);
