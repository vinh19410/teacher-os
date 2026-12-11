CREATE TABLE `dictionary_cache` (
	`word` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`payload_json` text,
	`expires_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `dictionary_cache_expires_at_idx` ON `dictionary_cache` (`expires_at`);
