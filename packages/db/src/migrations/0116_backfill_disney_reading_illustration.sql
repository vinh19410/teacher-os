-- sysex-first-step-gt2-b01: study_pack_exercise
UPDATE `study_pack_exercise`
SET
	`image_url` = '/study-pack-images/first-step-gt2/b01-disney-middle-east.webp',
	`updated_at` = cast(unixepoch('subsecond') * 1000 as integer)
WHERE `id` = 'sysex-first-step-gt2-b01'
	AND `skill` = 'reading'
	AND TRIM(`image_url`) = '';
--> statement-breakpoint
-- sysex-first-step-gt2-b01: assignment_prompt (active & @superseded: clones; no updated_at column)
UPDATE `assignment_prompt`
SET `image_url` = '/study-pack-images/first-step-gt2/b01-disney-middle-east.webp'
WHERE (
		`library_ref` = 'library_exercise:sysex-first-step-gt2-b01'
		OR SUBSTR(`library_ref`, 1, 53) = 'library_exercise:sysex-first-step-gt2-b01@superseded:'
	)
	AND `skill` = 'reading'
	AND `type` <> 'diagram'
	AND TRIM(`image_url`) = '';
