CREATE TABLE `quiz_attempt_media` (
	`id` text PRIMARY KEY NOT NULL,
	`attempt_id` text NOT NULL,
	`org_id` text NOT NULL,
	`position` integer NOT NULL,
	`media_key` text NOT NULL,
	`media_name` text NOT NULL,
	`media_type` text NOT NULL,
	`media_size` integer NOT NULL,
	`uploaded_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`attempt_id`) REFERENCES `quiz_attempt`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "quiz_attempt_media_position_ck" CHECK("quiz_attempt_media"."position" >= 1),
	CONSTRAINT "quiz_attempt_media_size_ck" CHECK("quiz_attempt_media"."media_size" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quiz_attempt_media_attempt_pos_uq` ON `quiz_attempt_media` (`attempt_id`,`position`);--> statement-breakpoint
CREATE INDEX `quiz_attempt_media_org_attempt_idx` ON `quiz_attempt_media` (`org_id`,`attempt_id`,`position`);--> statement-breakpoint
CREATE INDEX `quiz_attempt_media_org_idx` ON `quiz_attempt_media` (`org_id`);--> statement-breakpoint
ALTER TABLE `speaking_transcript_analysis` ADD `file_results_json` text;--> statement-breakpoint
INSERT OR IGNORE INTO `quiz_attempt_media` (
	`id`,
	`attempt_id`,
	`org_id`,
	`position`,
	`media_key`,
	`media_name`,
	`media_type`,
	`media_size`,
	`uploaded_at`
)
SELECT
	'qam_' || `qa`.`id`,
	`qa`.`id`,
	`qa`.`org_id`,
	1,
	`qa`.`media_key`,
	COALESCE(`qa`.`media_name`, ''),
	COALESCE(`qa`.`media_type`, ''),
	CASE
		WHEN `qa`.`media_size` IS NOT NULL AND `qa`.`media_size` >= 0 THEN `qa`.`media_size`
		ELSE 0
	END,
	COALESCE(
		`qa`.`media_uploaded_at`,
		`qa`.`submitted_at`,
		`qa`.`started_at`,
		cast(unixepoch('subsecond') * 1000 as integer)
	)
FROM `quiz_attempt` AS `qa`
WHERE `qa`.`media_key` IS NOT NULL
	AND `qa`.`media_key` <> ''
	AND NOT EXISTS (
		SELECT 1
		FROM `quiz_attempt_media` AS `m`
		WHERE `m`.`attempt_id` = `qa`.`id`
	);