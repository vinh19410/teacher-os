ALTER TABLE `quiz_attempt` ADD `total_questions` integer;--> statement-breakpoint
UPDATE `quiz_attempt`
SET `total_questions` = CASE
	WHEN (
		CASE
			WHEN `quiz_attempt`.`mode` = 'assignment' THEN (
				SELECT `ap`.`skill`
				FROM `class_assignment` AS `ca`
				INNER JOIN `assignment_prompt` AS `ap`
					ON `ap`.`id` = `ca`.`prompt_id`
					AND `ap`.`org_id` = `ca`.`org_id`
				WHERE `ca`.`id` = `quiz_attempt`.`assignment_id`
					AND `ca`.`org_id` = `quiz_attempt`.`org_id`
				LIMIT 1
			)
			WHEN `quiz_attempt`.`mode` = 'practice' AND `quiz_attempt`.`test_id` IS NOT NULL THEN (
				SELECT `at`.`skill`
				FROM `assignment_test` AS `at`
				WHERE `at`.`id` = `quiz_attempt`.`test_id`
					AND `at`.`org_id` = `quiz_attempt`.`org_id`
				LIMIT 1
			)
			ELSE NULL
		END
	) IN ('reading', 'listening', 'grammar', 'vocabulary')
	OR (`quiz_attempt`.`mode` = 'practice' AND `quiz_attempt`.`test_id` IS NULL)
	THEN
		CASE
			WHEN `quiz_attempt`.`questions_snapshot` IN ('', '[]') THEN 0
			WHEN json_valid(`quiz_attempt`.`questions_snapshot`) = 1 THEN
				CASE
					WHEN json_type(`quiz_attempt`.`questions_snapshot`) = 'array' THEN
						(SELECT COUNT(*) FROM json_each(`quiz_attempt`.`questions_snapshot`) AS `je` WHERE `je`.`type` = 'object')
					ELSE 0
				END
			ELSE 0
		END
	ELSE 0
END
WHERE `total_questions` IS NULL;--> statement-breakpoint
CREATE INDEX `assignment_test_part_prompt_idx` ON `assignment_test_part` (`prompt_id`);--> statement-breakpoint
CREATE INDEX `class_assignment_org_prompt_idx` ON `class_assignment` (`prompt_id`,`org_id`);--> statement-breakpoint
CREATE INDEX `study_pack_item_source_idx` ON `study_pack_item` (`source_kind`,`source_id`);--> statement-breakpoint
CREATE INDEX `assignment_prompt_org_manual_created_idx` ON `assignment_prompt` (`org_id`,`created_at`,`id`) WHERE `library_ref` IS NULL;--> statement-breakpoint
CREATE INDEX `student_email_normalized_idx` ON `student` (lower(trim("email")));
