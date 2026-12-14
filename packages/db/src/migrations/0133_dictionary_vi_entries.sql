CREATE TABLE `dictionary_vi_entry` (
	`word` text PRIMARY KEY NOT NULL,
	`phonetic` text,
	`translation` text NOT NULL,
	`payload_json` text NOT NULL,
	`source_version` text NOT NULL,
	`updated_at` integer NOT NULL
);
