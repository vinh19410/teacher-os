WITH `paraphrase_candidates` AS (
	SELECT
		`id`,
		`example`,
		trim(
			substr(
				ltrim(`example`, ' ' || CHAR(9) || CHAR(10) || CHAR(13) || CHAR(160)),
				instr(ltrim(`example`, ' ' || CHAR(9) || CHAR(10) || CHAR(13) || CHAR(160)), ':') + 1
			),
			' ' || CHAR(9) || CHAR(10) || CHAR(13) || CHAR(160)
		) AS `stripped`
	FROM `vocab_word`
	WHERE `example` IS NOT NULL
		AND lower(ltrim(`example`, ' ' || CHAR(9) || CHAR(10) || CHAR(13) || CHAR(160))) LIKE 'paraphrase%'
		AND instr(ltrim(`example`, ' ' || CHAR(9) || CHAR(10) || CHAR(13) || CHAR(160)), ':') > 0
		AND trim(
			substr(
				ltrim(`example`, ' ' || CHAR(9) || CHAR(10) || CHAR(13) || CHAR(160)),
				1,
				instr(ltrim(`example`, ' ' || CHAR(9) || CHAR(10) || CHAR(13) || CHAR(160)), ':') - 1
			),
			' ' || CHAR(9) || CHAR(10) || CHAR(13) || CHAR(160)
		) COLLATE NOCASE = 'paraphrase'
),
`cleaned_examples` AS (
	SELECT
		`id`,
		NULLIF(
			CASE
				WHEN lower(`stripped`) LIKE '%(basic listening)'
					THEN trim(substr(`stripped`, 1, length(`stripped`) - length('(basic listening)')), ' ' || CHAR(9) || CHAR(10) || CHAR(13) || CHAR(160))
				WHEN lower(`stripped`) LIKE '%(reading)'
					THEN trim(substr(`stripped`, 1, length(`stripped`) - length('(reading)')), ' ' || CHAR(9) || CHAR(10) || CHAR(13) || CHAR(160))
				WHEN lower(`stripped`) LIKE '%(listening)'
					THEN trim(substr(`stripped`, 1, length(`stripped`) - length('(listening)')), ' ' || CHAR(9) || CHAR(10) || CHAR(13) || CHAR(160))
				WHEN lower(`stripped`) LIKE '%(writing)'
					THEN trim(substr(`stripped`, 1, length(`stripped`) - length('(writing)')), ' ' || CHAR(9) || CHAR(10) || CHAR(13) || CHAR(160))
				WHEN lower(`stripped`) LIKE '%(speaking)'
					THEN trim(substr(`stripped`, 1, length(`stripped`) - length('(speaking)')), ' ' || CHAR(9) || CHAR(10) || CHAR(13) || CHAR(160))
				ELSE `stripped`
			END,
			''
		) AS `new_example`
	FROM `paraphrase_candidates`
)
UPDATE `vocab_word`
SET
	`example` = `cleaned_examples`.`new_example`,
	`updated_at` = cast(unixepoch('subsecond') * 1000 as integer)
FROM `cleaned_examples`
WHERE `vocab_word`.`id` = `cleaned_examples`.`id`
	AND `vocab_word`.`example` IS NOT `cleaned_examples`.`new_example`;
