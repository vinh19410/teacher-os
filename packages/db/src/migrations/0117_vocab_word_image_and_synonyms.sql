ALTER TABLE `vocab_word` ADD `image_key` text;
--> statement-breakpoint
ALTER TABLE `vocab_word` ADD `image_url` text;
--> statement-breakpoint
ALTER TABLE `vocab_word` ADD `synonyms` text;
--> statement-breakpoint
UPDATE `vocab_word`
SET `image_url` = (
	SELECT lw.`picture_url`
	FROM `vocab_deck` d
	INNER JOIN `vocab_library_word` lw
		ON lw.`deck_id` = d.`source_library_deck_id`
		AND lw.`word` = `vocab_word`.`word`
	WHERE d.`id` = `vocab_word`.`deck_id`
		AND d.`source_library_deck_id` IS NOT NULL
		AND lw.`picture_url` IS NOT NULL
		AND trim(lw.`picture_url`) != ''
	ORDER BY lw.`sort_order` ASC, lw.`id` ASC
	LIMIT 1
)
WHERE `image_url` IS NULL
	AND `image_key` IS NULL
	AND EXISTS (
		SELECT 1
		FROM `vocab_deck` d
		INNER JOIN `vocab_library_word` lw
			ON lw.`deck_id` = d.`source_library_deck_id`
			AND lw.`word` = `vocab_word`.`word`
		WHERE d.`id` = `vocab_word`.`deck_id`
			AND d.`source_library_deck_id` IS NOT NULL
			AND lw.`picture_url` IS NOT NULL
			AND trim(lw.`picture_url`) != ''
	);
