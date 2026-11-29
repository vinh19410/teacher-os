-- CHỈ ĐỌC. Kỳ vọng ngay sau bước 02: old_* = 0, bridge_items = bridge_exercises = 62,
-- class_links / copied_prompts / class_assignments bằng đúng số ở bước 01, dangling_items = 0.
SELECT
  (SELECT COUNT(*) FROM study_pack WHERE id = 'syspack-first-step-gt2') AS old_pack,
  (SELECT COUNT(*) FROM study_pack_exercise WHERE id LIKE 'sysex-first-step-gt2-%') AS old_exercises,
  (SELECT COUNT(*) FROM study_pack_item WHERE pack_id = 'syspack-ielts-bridge') AS bridge_items,
  (SELECT COUNT(*) FROM study_pack_exercise WHERE id LIKE 'sysex-ielts-bridge-%') AS bridge_exercises,
  (SELECT COUNT(*) FROM class_study_pack WHERE pack_id = 'syspack-ielts-bridge') AS class_links,
  (SELECT COUNT(*) FROM assignment_prompt WHERE library_ref LIKE 'library_exercise:sysex-ielts-bridge-%') AS copied_prompts,
  (SELECT COUNT(*) FROM class_assignment a JOIN class_study_pack c ON c.id = a.class_study_pack_id WHERE c.pack_id = 'syspack-ielts-bridge') AS class_assignments,
  (SELECT COUNT(*) FROM study_pack_item i WHERE i.source_kind = 'library_exercise'
     AND NOT EXISTS (SELECT 1 FROM study_pack_exercise e WHERE e.id = i.source_id)) AS dangling_items;
