ALTER TABLE `study_pack_exercise` ADD `groups` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `study_pack_exercise` ADD `source_url` text;--> statement-breakpoint
ALTER TABLE `study_pack_exercise` ADD `source_checksum` text;--> statement-breakpoint
ALTER TABLE `study_pack_exercise` ADD `content_version` integer DEFAULT 1 NOT NULL;