-- Forward-only, idempotent rename of legacy "Mô hình Kỷ luật" / "mô hình kỷ luận" / "Bộ đề tự học" labels to "Self Study Plan"
UPDATE `study_pack`
SET
	`title` = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(`title`, 'Mô hình Kỷ luật', 'Self Study Plan'), 'Mô hình kỷ luật', 'Self Study Plan'), 'mô hình kỷ luật', 'Self Study Plan'), 'mô hình Kỷ luật', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬT', 'Self Study Plan'), 'Mô hình Kỷ luận', 'Self Study Plan'), 'Mô hình kỷ luận', 'Self Study Plan'), 'mô hình kỷ luận', 'Self Study Plan'), 'mô hình Kỷ luận', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬN', 'Self Study Plan'), 'Bộ đề tự học', 'Self Study Plan'), 'Bộ đề Tự học', 'Self Study Plan'), 'bộ đề tự học', 'Self Study Plan'), 'BỘ ĐỀ TỰ HỌC', 'Self Study Plan'),
	`description` = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(`description`, 'Mô hình Kỷ luật', 'Self Study Plan'), 'Mô hình kỷ luật', 'Self Study Plan'), 'mô hình kỷ luật', 'Self Study Plan'), 'mô hình Kỷ luật', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬT', 'Self Study Plan'), 'Mô hình Kỷ luận', 'Self Study Plan'), 'Mô hình kỷ luận', 'Self Study Plan'), 'mô hình kỷ luận', 'Self Study Plan'), 'mô hình Kỷ luận', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬN', 'Self Study Plan'), 'Bộ đề tự học', 'Self Study Plan'), 'Bộ đề Tự học', 'Self Study Plan'), 'bộ đề tự học', 'Self Study Plan'), 'BỘ ĐỀ TỰ HỌC', 'Self Study Plan'), 'rèn luyện kỷ luật học tập', 'duy trì thói quen tự học'), 'rèn kỷ luật học tập', 'duy trì thói quen tự học'),
	`updated_at` = cast(unixepoch('subsecond') * 1000 as integer)
WHERE INSTR(`title`, 'Mô hình Kỷ luật') > 0
	OR INSTR(`title`, 'Mô hình kỷ luật') > 0
	OR INSTR(`title`, 'mô hình kỷ luật') > 0
	OR INSTR(`title`, 'mô hình Kỷ luật') > 0
	OR INSTR(`title`, 'MÔ HÌNH KỶ LUẬT') > 0
	OR INSTR(`title`, 'Mô hình Kỷ luận') > 0
	OR INSTR(`title`, 'Mô hình kỷ luận') > 0
	OR INSTR(`title`, 'mô hình kỷ luận') > 0
	OR INSTR(`title`, 'mô hình Kỷ luận') > 0
	OR INSTR(`title`, 'MÔ HÌNH KỶ LUẬN') > 0
	OR INSTR(`title`, 'Bộ đề tự học') > 0
	OR INSTR(`title`, 'Bộ đề Tự học') > 0
	OR INSTR(`title`, 'bộ đề tự học') > 0
	OR INSTR(`title`, 'BỘ ĐỀ TỰ HỌC') > 0
	OR INSTR(`description`, 'Mô hình Kỷ luật') > 0
	OR INSTR(`description`, 'Mô hình kỷ luật') > 0
	OR INSTR(`description`, 'mô hình kỷ luật') > 0
	OR INSTR(`description`, 'mô hình Kỷ luật') > 0
	OR INSTR(`description`, 'MÔ HÌNH KỶ LUẬT') > 0
	OR INSTR(`description`, 'Mô hình Kỷ luận') > 0
	OR INSTR(`description`, 'Mô hình kỷ luận') > 0
	OR INSTR(`description`, 'mô hình kỷ luận') > 0
	OR INSTR(`description`, 'mô hình Kỷ luận') > 0
	OR INSTR(`description`, 'MÔ HÌNH KỶ LUẬN') > 0
	OR INSTR(`description`, 'Bộ đề tự học') > 0
	OR INSTR(`description`, 'Bộ đề Tự học') > 0
	OR INSTR(`description`, 'bộ đề tự học') > 0
	OR INSTR(`description`, 'BỘ ĐỀ TỰ HỌC') > 0
	OR INSTR(`description`, 'rèn luyện kỷ luật học tập') > 0
	OR INSTR(`description`, 'rèn kỷ luật học tập') > 0;
--> statement-breakpoint
UPDATE `class_study_pack`
SET
	`title` = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(`title`, 'Mô hình Kỷ luật', 'Self Study Plan'), 'Mô hình kỷ luật', 'Self Study Plan'), 'mô hình kỷ luật', 'Self Study Plan'), 'mô hình Kỷ luật', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬT', 'Self Study Plan'), 'Mô hình Kỷ luận', 'Self Study Plan'), 'Mô hình kỷ luận', 'Self Study Plan'), 'mô hình kỷ luận', 'Self Study Plan'), 'mô hình Kỷ luận', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬN', 'Self Study Plan'), 'Bộ đề tự học', 'Self Study Plan'), 'Bộ đề Tự học', 'Self Study Plan'), 'bộ đề tự học', 'Self Study Plan'), 'BỘ ĐỀ TỰ HỌC', 'Self Study Plan')
WHERE INSTR(`title`, 'Mô hình Kỷ luật') > 0
	OR INSTR(`title`, 'Mô hình kỷ luật') > 0
	OR INSTR(`title`, 'mô hình kỷ luật') > 0
	OR INSTR(`title`, 'mô hình Kỷ luật') > 0
	OR INSTR(`title`, 'MÔ HÌNH KỶ LUẬT') > 0
	OR INSTR(`title`, 'Mô hình Kỷ luận') > 0
	OR INSTR(`title`, 'Mô hình kỷ luận') > 0
	OR INSTR(`title`, 'mô hình kỷ luận') > 0
	OR INSTR(`title`, 'mô hình Kỷ luận') > 0
	OR INSTR(`title`, 'MÔ HÌNH KỶ LUẬN') > 0
	OR INSTR(`title`, 'Bộ đề tự học') > 0
	OR INSTR(`title`, 'Bộ đề Tự học') > 0
	OR INSTR(`title`, 'bộ đề tự học') > 0
	OR INSTR(`title`, 'BỘ ĐỀ TỰ HỌC') > 0;
--> statement-breakpoint
UPDATE `study_pack_exercise`
SET
	`title` = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(`title`, 'Mô hình Kỷ luật', 'Self Study Plan'), 'Mô hình kỷ luật', 'Self Study Plan'), 'mô hình kỷ luật', 'Self Study Plan'), 'mô hình Kỷ luật', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬT', 'Self Study Plan'), 'Mô hình Kỷ luận', 'Self Study Plan'), 'Mô hình kỷ luận', 'Self Study Plan'), 'mô hình kỷ luận', 'Self Study Plan'), 'mô hình Kỷ luận', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬN', 'Self Study Plan'), 'Bộ đề tự học', 'Self Study Plan'), 'Bộ đề Tự học', 'Self Study Plan'), 'bộ đề tự học', 'Self Study Plan'), 'BỘ ĐỀ TỰ HỌC', 'Self Study Plan'),
	`intro` = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(`intro`, 'Mô hình Kỷ luật', 'Self Study Plan'), 'Mô hình kỷ luật', 'Self Study Plan'), 'mô hình kỷ luật', 'Self Study Plan'), 'mô hình Kỷ luật', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬT', 'Self Study Plan'), 'Mô hình Kỷ luận', 'Self Study Plan'), 'Mô hình kỷ luận', 'Self Study Plan'), 'mô hình kỷ luận', 'Self Study Plan'), 'mô hình Kỷ luận', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬN', 'Self Study Plan'), 'Bộ đề tự học', 'Self Study Plan'), 'Bộ đề Tự học', 'Self Study Plan'), 'bộ đề tự học', 'Self Study Plan'), 'BỘ ĐỀ TỰ HỌC', 'Self Study Plan'), 'rèn luyện kỷ luật học tập', 'duy trì thói quen tự học'), 'rèn kỷ luật học tập', 'duy trì thói quen tự học'),
	`note` = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(`note`, 'Mô hình Kỷ luật', 'Self Study Plan'), 'Mô hình kỷ luật', 'Self Study Plan'), 'mô hình kỷ luật', 'Self Study Plan'), 'mô hình Kỷ luật', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬT', 'Self Study Plan'), 'Mô hình Kỷ luận', 'Self Study Plan'), 'Mô hình kỷ luận', 'Self Study Plan'), 'mô hình kỷ luận', 'Self Study Plan'), 'mô hình Kỷ luận', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬN', 'Self Study Plan'), 'Bộ đề tự học', 'Self Study Plan'), 'Bộ đề Tự học', 'Self Study Plan'), 'bộ đề tự học', 'Self Study Plan'), 'BỘ ĐỀ TỰ HỌC', 'Self Study Plan'), 'rèn luyện kỷ luật học tập', 'duy trì thói quen tự học'), 'rèn kỷ luật học tập', 'duy trì thói quen tự học'),
	`updated_at` = cast(unixepoch('subsecond') * 1000 as integer)
WHERE INSTR(`title`, 'Mô hình Kỷ luật') > 0
	OR INSTR(`title`, 'Mô hình kỷ luật') > 0
	OR INSTR(`title`, 'mô hình kỷ luật') > 0
	OR INSTR(`title`, 'mô hình Kỷ luật') > 0
	OR INSTR(`title`, 'MÔ HÌNH KỶ LUẬT') > 0
	OR INSTR(`title`, 'Mô hình Kỷ luận') > 0
	OR INSTR(`title`, 'Mô hình kỷ luận') > 0
	OR INSTR(`title`, 'mô hình kỷ luận') > 0
	OR INSTR(`title`, 'mô hình Kỷ luận') > 0
	OR INSTR(`title`, 'MÔ HÌNH KỶ LUẬN') > 0
	OR INSTR(`title`, 'Bộ đề tự học') > 0
	OR INSTR(`title`, 'Bộ đề Tự học') > 0
	OR INSTR(`title`, 'bộ đề tự học') > 0
	OR INSTR(`title`, 'BỘ ĐỀ TỰ HỌC') > 0
	OR INSTR(`intro`, 'Mô hình Kỷ luật') > 0
	OR INSTR(`intro`, 'Mô hình kỷ luật') > 0
	OR INSTR(`intro`, 'mô hình kỷ luật') > 0
	OR INSTR(`intro`, 'mô hình Kỷ luật') > 0
	OR INSTR(`intro`, 'MÔ HÌNH KỶ LUẬT') > 0
	OR INSTR(`intro`, 'Mô hình Kỷ luận') > 0
	OR INSTR(`intro`, 'Mô hình kỷ luận') > 0
	OR INSTR(`intro`, 'mô hình kỷ luận') > 0
	OR INSTR(`intro`, 'mô hình Kỷ luận') > 0
	OR INSTR(`intro`, 'MÔ HÌNH KỶ LUẬN') > 0
	OR INSTR(`intro`, 'Bộ đề tự học') > 0
	OR INSTR(`intro`, 'Bộ đề Tự học') > 0
	OR INSTR(`intro`, 'bộ đề tự học') > 0
	OR INSTR(`intro`, 'BỘ ĐỀ TỰ HỌC') > 0
	OR INSTR(`intro`, 'rèn luyện kỷ luật học tập') > 0
	OR INSTR(`intro`, 'rèn kỷ luật học tập') > 0
	OR INSTR(`note`, 'Mô hình Kỷ luật') > 0
	OR INSTR(`note`, 'Mô hình kỷ luật') > 0
	OR INSTR(`note`, 'mô hình kỷ luật') > 0
	OR INSTR(`note`, 'mô hình Kỷ luật') > 0
	OR INSTR(`note`, 'MÔ HÌNH KỶ LUẬT') > 0
	OR INSTR(`note`, 'Mô hình Kỷ luận') > 0
	OR INSTR(`note`, 'Mô hình kỷ luận') > 0
	OR INSTR(`note`, 'mô hình kỷ luận') > 0
	OR INSTR(`note`, 'mô hình Kỷ luận') > 0
	OR INSTR(`note`, 'MÔ HÌNH KỶ LUẬN') > 0
	OR INSTR(`note`, 'Bộ đề tự học') > 0
	OR INSTR(`note`, 'Bộ đề Tự học') > 0
	OR INSTR(`note`, 'bộ đề tự học') > 0
	OR INSTR(`note`, 'BỘ ĐỀ TỰ HỌC') > 0
	OR INSTR(`note`, 'rèn luyện kỷ luật học tập') > 0
	OR INSTR(`note`, 'rèn kỷ luật học tập') > 0;
--> statement-breakpoint
UPDATE `study_pack_item`
SET
	`note` = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(`note`, 'Mô hình Kỷ luật', 'Self Study Plan'), 'Mô hình kỷ luật', 'Self Study Plan'), 'mô hình kỷ luật', 'Self Study Plan'), 'mô hình Kỷ luật', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬT', 'Self Study Plan'), 'Mô hình Kỷ luận', 'Self Study Plan'), 'Mô hình kỷ luận', 'Self Study Plan'), 'mô hình kỷ luận', 'Self Study Plan'), 'mô hình Kỷ luận', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬN', 'Self Study Plan'), 'Bộ đề tự học', 'Self Study Plan'), 'Bộ đề Tự học', 'Self Study Plan'), 'bộ đề tự học', 'Self Study Plan'), 'BỘ ĐỀ TỰ HỌC', 'Self Study Plan'), 'rèn luyện kỷ luật học tập', 'duy trì thói quen tự học'), 'rèn kỷ luật học tập', 'duy trì thói quen tự học')
WHERE INSTR(`note`, 'Mô hình Kỷ luật') > 0
	OR INSTR(`note`, 'Mô hình kỷ luật') > 0
	OR INSTR(`note`, 'mô hình kỷ luật') > 0
	OR INSTR(`note`, 'mô hình Kỷ luật') > 0
	OR INSTR(`note`, 'MÔ HÌNH KỶ LUẬT') > 0
	OR INSTR(`note`, 'Mô hình Kỷ luận') > 0
	OR INSTR(`note`, 'Mô hình kỷ luận') > 0
	OR INSTR(`note`, 'mô hình kỷ luận') > 0
	OR INSTR(`note`, 'mô hình Kỷ luận') > 0
	OR INSTR(`note`, 'MÔ HÌNH KỶ LUẬN') > 0
	OR INSTR(`note`, 'Bộ đề tự học') > 0
	OR INSTR(`note`, 'Bộ đề Tự học') > 0
	OR INSTR(`note`, 'bộ đề tự học') > 0
	OR INSTR(`note`, 'BỘ ĐỀ TỰ HỌC') > 0
	OR INSTR(`note`, 'rèn luyện kỷ luật học tập') > 0
	OR INSTR(`note`, 'rèn kỷ luật học tập') > 0;
--> statement-breakpoint
UPDATE `assignment_prompt`
SET
	`title` = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(`title`, 'Mô hình Kỷ luật', 'Self Study Plan'), 'Mô hình kỷ luật', 'Self Study Plan'), 'mô hình kỷ luật', 'Self Study Plan'), 'mô hình Kỷ luật', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬT', 'Self Study Plan'), 'Mô hình Kỷ luận', 'Self Study Plan'), 'Mô hình kỷ luận', 'Self Study Plan'), 'mô hình kỷ luận', 'Self Study Plan'), 'mô hình Kỷ luận', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬN', 'Self Study Plan'), 'Bộ đề tự học', 'Self Study Plan'), 'Bộ đề Tự học', 'Self Study Plan'), 'bộ đề tự học', 'Self Study Plan'), 'BỘ ĐỀ TỰ HỌC', 'Self Study Plan'),
	`prompt` = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(`prompt`, 'Mô hình Kỷ luật', 'Self Study Plan'), 'Mô hình kỷ luật', 'Self Study Plan'), 'mô hình kỷ luật', 'Self Study Plan'), 'mô hình Kỷ luật', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬT', 'Self Study Plan'), 'Mô hình Kỷ luận', 'Self Study Plan'), 'Mô hình kỷ luận', 'Self Study Plan'), 'mô hình kỷ luận', 'Self Study Plan'), 'mô hình Kỷ luận', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬN', 'Self Study Plan'), 'Bộ đề tự học', 'Self Study Plan'), 'Bộ đề Tự học', 'Self Study Plan'), 'bộ đề tự học', 'Self Study Plan'), 'BỘ ĐỀ TỰ HỌC', 'Self Study Plan'), 'rèn luyện kỷ luật học tập', 'duy trì thói quen tự học'), 'rèn kỷ luật học tập', 'duy trì thói quen tự học'),
	`intro` = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(`intro`, 'Mô hình Kỷ luật', 'Self Study Plan'), 'Mô hình kỷ luật', 'Self Study Plan'), 'mô hình kỷ luật', 'Self Study Plan'), 'mô hình Kỷ luật', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬT', 'Self Study Plan'), 'Mô hình Kỷ luận', 'Self Study Plan'), 'Mô hình kỷ luận', 'Self Study Plan'), 'mô hình kỷ luận', 'Self Study Plan'), 'mô hình Kỷ luận', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬN', 'Self Study Plan'), 'Bộ đề tự học', 'Self Study Plan'), 'Bộ đề Tự học', 'Self Study Plan'), 'bộ đề tự học', 'Self Study Plan'), 'BỘ ĐỀ TỰ HỌC', 'Self Study Plan'), 'rèn luyện kỷ luật học tập', 'duy trì thói quen tự học'), 'rèn kỷ luật học tập', 'duy trì thói quen tự học'),
	`note` = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(`note`, 'Mô hình Kỷ luật', 'Self Study Plan'), 'Mô hình kỷ luật', 'Self Study Plan'), 'mô hình kỷ luật', 'Self Study Plan'), 'mô hình Kỷ luật', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬT', 'Self Study Plan'), 'Mô hình Kỷ luận', 'Self Study Plan'), 'Mô hình kỷ luận', 'Self Study Plan'), 'mô hình kỷ luận', 'Self Study Plan'), 'mô hình Kỷ luận', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬN', 'Self Study Plan'), 'Bộ đề tự học', 'Self Study Plan'), 'Bộ đề Tự học', 'Self Study Plan'), 'bộ đề tự học', 'Self Study Plan'), 'BỘ ĐỀ TỰ HỌC', 'Self Study Plan'), 'rèn luyện kỷ luật học tập', 'duy trì thói quen tự học'), 'rèn kỷ luật học tập', 'duy trì thói quen tự học')
WHERE INSTR(`title`, 'Mô hình Kỷ luật') > 0
	OR INSTR(`title`, 'Mô hình kỷ luật') > 0
	OR INSTR(`title`, 'mô hình kỷ luật') > 0
	OR INSTR(`title`, 'mô hình Kỷ luật') > 0
	OR INSTR(`title`, 'MÔ HÌNH KỶ LUẬT') > 0
	OR INSTR(`title`, 'Mô hình Kỷ luận') > 0
	OR INSTR(`title`, 'Mô hình kỷ luận') > 0
	OR INSTR(`title`, 'mô hình kỷ luận') > 0
	OR INSTR(`title`, 'mô hình Kỷ luận') > 0
	OR INSTR(`title`, 'MÔ HÌNH KỶ LUẬN') > 0
	OR INSTR(`title`, 'Bộ đề tự học') > 0
	OR INSTR(`title`, 'Bộ đề Tự học') > 0
	OR INSTR(`title`, 'bộ đề tự học') > 0
	OR INSTR(`title`, 'BỘ ĐỀ TỰ HỌC') > 0
	OR INSTR(`prompt`, 'Mô hình Kỷ luật') > 0
	OR INSTR(`prompt`, 'Mô hình kỷ luật') > 0
	OR INSTR(`prompt`, 'mô hình kỷ luật') > 0
	OR INSTR(`prompt`, 'mô hình Kỷ luật') > 0
	OR INSTR(`prompt`, 'MÔ HÌNH KỶ LUẬT') > 0
	OR INSTR(`prompt`, 'Mô hình Kỷ luận') > 0
	OR INSTR(`prompt`, 'Mô hình kỷ luận') > 0
	OR INSTR(`prompt`, 'mô hình kỷ luận') > 0
	OR INSTR(`prompt`, 'mô hình Kỷ luận') > 0
	OR INSTR(`prompt`, 'MÔ HÌNH KỶ LUẬN') > 0
	OR INSTR(`prompt`, 'Bộ đề tự học') > 0
	OR INSTR(`prompt`, 'Bộ đề Tự học') > 0
	OR INSTR(`prompt`, 'bộ đề tự học') > 0
	OR INSTR(`prompt`, 'BỘ ĐỀ TỰ HỌC') > 0
	OR INSTR(`prompt`, 'rèn luyện kỷ luật học tập') > 0
	OR INSTR(`prompt`, 'rèn kỷ luật học tập') > 0
	OR INSTR(`intro`, 'Mô hình Kỷ luật') > 0
	OR INSTR(`intro`, 'Mô hình kỷ luật') > 0
	OR INSTR(`intro`, 'mô hình kỷ luật') > 0
	OR INSTR(`intro`, 'mô hình Kỷ luật') > 0
	OR INSTR(`intro`, 'MÔ HÌNH KỶ LUẬT') > 0
	OR INSTR(`intro`, 'Mô hình Kỷ luận') > 0
	OR INSTR(`intro`, 'Mô hình kỷ luận') > 0
	OR INSTR(`intro`, 'mô hình kỷ luận') > 0
	OR INSTR(`intro`, 'mô hình Kỷ luận') > 0
	OR INSTR(`intro`, 'MÔ HÌNH KỶ LUẬN') > 0
	OR INSTR(`intro`, 'Bộ đề tự học') > 0
	OR INSTR(`intro`, 'Bộ đề Tự học') > 0
	OR INSTR(`intro`, 'bộ đề tự học') > 0
	OR INSTR(`intro`, 'BỘ ĐỀ TỰ HỌC') > 0
	OR INSTR(`intro`, 'rèn luyện kỷ luật học tập') > 0
	OR INSTR(`intro`, 'rèn kỷ luật học tập') > 0
	OR INSTR(`note`, 'Mô hình Kỷ luật') > 0
	OR INSTR(`note`, 'Mô hình kỷ luật') > 0
	OR INSTR(`note`, 'mô hình kỷ luật') > 0
	OR INSTR(`note`, 'mô hình Kỷ luật') > 0
	OR INSTR(`note`, 'MÔ HÌNH KỶ LUẬT') > 0
	OR INSTR(`note`, 'Mô hình Kỷ luận') > 0
	OR INSTR(`note`, 'Mô hình kỷ luận') > 0
	OR INSTR(`note`, 'mô hình kỷ luận') > 0
	OR INSTR(`note`, 'mô hình Kỷ luận') > 0
	OR INSTR(`note`, 'MÔ HÌNH KỶ LUẬN') > 0
	OR INSTR(`note`, 'Bộ đề tự học') > 0
	OR INSTR(`note`, 'Bộ đề Tự học') > 0
	OR INSTR(`note`, 'bộ đề tự học') > 0
	OR INSTR(`note`, 'BỘ ĐỀ TỰ HỌC') > 0
	OR INSTR(`note`, 'rèn luyện kỷ luật học tập') > 0
	OR INSTR(`note`, 'rèn kỷ luật học tập') > 0;
--> statement-breakpoint
UPDATE `class_assignment`
SET
	`title` = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(`title`, 'Mô hình Kỷ luật', 'Self Study Plan'), 'Mô hình kỷ luật', 'Self Study Plan'), 'mô hình kỷ luật', 'Self Study Plan'), 'mô hình Kỷ luật', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬT', 'Self Study Plan'), 'Mô hình Kỷ luận', 'Self Study Plan'), 'Mô hình kỷ luận', 'Self Study Plan'), 'mô hình kỷ luận', 'Self Study Plan'), 'mô hình Kỷ luận', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬN', 'Self Study Plan'), 'Bộ đề tự học', 'Self Study Plan'), 'Bộ đề Tự học', 'Self Study Plan'), 'bộ đề tự học', 'Self Study Plan'), 'BỘ ĐỀ TỰ HỌC', 'Self Study Plan'),
	`note` = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(`note`, 'Mô hình Kỷ luật', 'Self Study Plan'), 'Mô hình kỷ luật', 'Self Study Plan'), 'mô hình kỷ luật', 'Self Study Plan'), 'mô hình Kỷ luật', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬT', 'Self Study Plan'), 'Mô hình Kỷ luận', 'Self Study Plan'), 'Mô hình kỷ luận', 'Self Study Plan'), 'mô hình kỷ luận', 'Self Study Plan'), 'mô hình Kỷ luận', 'Self Study Plan'), 'MÔ HÌNH KỶ LUẬN', 'Self Study Plan'), 'Bộ đề tự học', 'Self Study Plan'), 'Bộ đề Tự học', 'Self Study Plan'), 'bộ đề tự học', 'Self Study Plan'), 'BỘ ĐỀ TỰ HỌC', 'Self Study Plan'), 'rèn luyện kỷ luật học tập', 'duy trì thói quen tự học'), 'rèn kỷ luật học tập', 'duy trì thói quen tự học')
WHERE INSTR(`title`, 'Mô hình Kỷ luật') > 0
	OR INSTR(`title`, 'Mô hình kỷ luật') > 0
	OR INSTR(`title`, 'mô hình kỷ luật') > 0
	OR INSTR(`title`, 'mô hình Kỷ luật') > 0
	OR INSTR(`title`, 'MÔ HÌNH KỶ LUẬT') > 0
	OR INSTR(`title`, 'Mô hình Kỷ luận') > 0
	OR INSTR(`title`, 'Mô hình kỷ luận') > 0
	OR INSTR(`title`, 'mô hình kỷ luận') > 0
	OR INSTR(`title`, 'mô hình Kỷ luận') > 0
	OR INSTR(`title`, 'MÔ HÌNH KỶ LUẬN') > 0
	OR INSTR(`title`, 'Bộ đề tự học') > 0
	OR INSTR(`title`, 'Bộ đề Tự học') > 0
	OR INSTR(`title`, 'bộ đề tự học') > 0
	OR INSTR(`title`, 'BỘ ĐỀ TỰ HỌC') > 0
	OR INSTR(`note`, 'Mô hình Kỷ luật') > 0
	OR INSTR(`note`, 'Mô hình kỷ luật') > 0
	OR INSTR(`note`, 'mô hình kỷ luật') > 0
	OR INSTR(`note`, 'mô hình Kỷ luật') > 0
	OR INSTR(`note`, 'MÔ HÌNH KỶ LUẬT') > 0
	OR INSTR(`note`, 'Mô hình Kỷ luận') > 0
	OR INSTR(`note`, 'Mô hình kỷ luận') > 0
	OR INSTR(`note`, 'mô hình kỷ luận') > 0
	OR INSTR(`note`, 'mô hình Kỷ luận') > 0
	OR INSTR(`note`, 'MÔ HÌNH KỶ LUẬN') > 0
	OR INSTR(`note`, 'Bộ đề tự học') > 0
	OR INSTR(`note`, 'Bộ đề Tự học') > 0
	OR INSTR(`note`, 'bộ đề tự học') > 0
	OR INSTR(`note`, 'BỘ ĐỀ TỰ HỌC') > 0
	OR INSTR(`note`, 'rèn luyện kỷ luật học tập') > 0
	OR INSTR(`note`, 'rèn kỷ luật học tập') > 0;
