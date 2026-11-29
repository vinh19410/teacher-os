-- CHỈ ĐỌC. Chạy trước 02-convert-to-ielts-bridge.sql.
SELECT
  (SELECT COUNT(*) FROM study_pack_item WHERE pack_id = 'syspack-first-step-gt2') AS old_items,
  (SELECT COUNT(*) FROM study_pack_exercise WHERE id LIKE 'sysex-first-step-gt2-%') AS old_exercises,
  (SELECT COUNT(*) FROM study_pack WHERE id = 'syspack-ielts-bridge') AS bridge_pack,
  (SELECT COUNT(*) FROM study_pack_item WHERE source_id LIKE 'sysex-first-step-gt2-%' AND pack_id <> 'syspack-first-step-gt2') AS other_pack_refs,
  (SELECT COUNT(*) FROM study_pack WHERE source_pack_id = 'syspack-first-step-gt2') AS cloned_packs,
  (SELECT COUNT(*) FROM class_study_pack WHERE pack_id = 'syspack-first-step-gt2') AS class_links,
  (SELECT COUNT(*) FROM assignment_prompt WHERE library_ref LIKE 'library_exercise:sysex-first-step-gt2-%') AS copied_prompts,
  (SELECT COUNT(*) FROM class_assignment a JOIN class_study_pack c ON c.id = a.class_study_pack_id WHERE c.pack_id = 'syspack-first-step-gt2') AS class_assignments,
  (SELECT COUNT(*) FROM organization_holiday h JOIN class_study_pack c ON c.org_id = h.org_id
     WHERE c.pack_id = 'syspack-first-step-gt2' AND h.created_at > c.created_at AND h.to_date >= c.start_date) AS holidays_added_after_assign;
