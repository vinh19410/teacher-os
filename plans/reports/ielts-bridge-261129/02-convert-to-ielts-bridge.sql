-- GHI DỮ LIỆU. Chuyển bộ 62 bài "First Step/GT2" thành bộ "IELTS Bridge" bằng ID mới,
-- để ID cũ trống cho bộ 73 bài promote từ staging.
-- Chạy đúng MỘT lần, SAU khi đã ghi bookmark D1 Time Travel.

-- Guard: trạng thái không đúng kỳ vọng thì vi phạm NOT NULL và cả file bị huỷ.
INSERT INTO study_pack (id, title)
SELECT 'guard-ielts-bridge', NULL
WHERE NOT (
      (SELECT COUNT(*) FROM study_pack WHERE id = 'syspack-first-step-gt2' AND org_id IS NULL) = 1
  AND (SELECT COUNT(*) FROM study_pack_item WHERE pack_id = 'syspack-first-step-gt2') = 62
  AND (SELECT COUNT(*) FROM study_pack_item WHERE pack_id = 'syspack-first-step-gt2'
         AND source_kind = 'library_exercise' AND source_id LIKE 'sysex-first-step-gt2-%'
         AND id LIKE 'syspackitem-first-step-gt2-%') = 62
  AND (SELECT COUNT(*) FROM study_pack_exercise WHERE id LIKE 'sysex-first-step-gt2-%') = 62
  AND (SELECT COUNT(*) FROM study_pack_exercise WHERE id LIKE 'sysex-first-step-gt2-%'
         AND audio_key LIKE '%/parroto-%') = 0
  AND (SELECT COUNT(*) FROM study_pack_item WHERE source_id LIKE 'sysex-first-step-gt2-%'
         AND pack_id <> 'syspack-first-step-gt2') = 0
  AND (SELECT COUNT(*) FROM study_pack WHERE source_pack_id = 'syspack-first-step-gt2') = 0
  AND (SELECT COUNT(*) FROM study_pack WHERE id = 'syspack-ielts-bridge') = 0
  AND (SELECT COUNT(*) FROM study_pack_exercise WHERE id LIKE 'sysex-ielts-bridge-%') = 0
);

INSERT INTO study_pack_exercise (id, skill, part, type, title, band, level, intro, passage, audio_url, audio_key, transcript, questions, option_bank, note, status, created_by, created_at, updated_at)
SELECT replace(id, 'sysex-first-step-gt2-', 'sysex-ielts-bridge-'), skill, part, type, title, band, 'IELTS Bridge', intro, passage, audio_url, audio_key, transcript, questions, option_bank, note, status, created_by, created_at, cast(unixepoch('subsecond') * 1000 as integer)
FROM study_pack_exercise WHERE id LIKE 'sysex-first-step-gt2-%';

INSERT INTO study_pack (id, org_id, title, description, level, status, source_pack_id, created_by, created_at, updated_at)
SELECT 'syspack-ielts-bridge', org_id, 'IELTS Bridge — Mô hình Kỷ luật (15 phút/ngày)', 'Bộ 62 bài tập tự học IELTS Bridge (30 Reading, 32 Listening), mỗi ngày 15 phút rèn kỷ luật học tập.', 'IELTS Bridge', status, source_pack_id, created_by, created_at, cast(unixepoch('subsecond') * 1000 as integer)
FROM study_pack WHERE id = 'syspack-first-step-gt2';

INSERT INTO study_pack_item (id, pack_id, day_index, position, source_kind, source_id, note)
SELECT replace(id, 'syspackitem-first-step-gt2-', 'syspackitem-ielts-bridge-'), 'syspack-ielts-bridge', day_index, position, source_kind, replace(source_id, 'sysex-first-step-gt2-', 'sysex-ielts-bridge-'), note
FROM study_pack_item WHERE pack_id = 'syspack-first-step-gt2';

-- Lớp đang dùng: trỏ sang bộ mới, đổi tên hiển thị.
UPDATE class_study_pack
SET pack_id = 'syspack-ielts-bridge', title = 'IELTS Bridge — Mô hình Kỷ luật (15 phút/ngày)'
WHERE pack_id = 'syspack-first-step-gt2';

-- Đề đã sao chép về trung tâm: đổi liên kết nguồn để bộ 73 bài không tái dùng nội dung cũ.
UPDATE assignment_prompt
SET library_ref = replace(library_ref, 'library_exercise:sysex-first-step-gt2-', 'library_exercise:sysex-ielts-bridge-'),
    level = CASE WHEN level = 'IELTS First Step' THEN 'IELTS Bridge' ELSE level END
WHERE library_ref LIKE 'library_exercise:sysex-first-step-gt2-%';

DELETE FROM study_pack_item WHERE pack_id = 'syspack-first-step-gt2';
DELETE FROM study_pack_exercise WHERE id LIKE 'sysex-first-step-gt2-%';
DELETE FROM study_pack WHERE id = 'syspack-first-step-gt2';
