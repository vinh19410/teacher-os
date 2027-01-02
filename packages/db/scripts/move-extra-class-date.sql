-- GHI DỮ LIỆU: sao lưu D1 trước. Chuyển buổi còn nằm ở ngày cũ sang ngày lớp đã dời
-- tới, cho những ai chưa có buổi ở ngày mới. Giữ nguyên điểm danh và ghi chú.
-- Thay ba giá trị ở dòng dưới; lấy mã lớp và ngày từ find-classes-with-extra-dates.sql.
WITH fix AS (SELECT 'CLASS_ID' AS class_id, 'OLD_DATE' AS old_date, 'NEW_DATE' AS new_date)
UPDATE lesson
SET date = (SELECT new_date FROM fix),
    day = (strftime('%w', (SELECT new_date FROM fix)) + 6) % 7 + 1
WHERE class_id = (SELECT class_id FROM fix)
  AND date = (SELECT old_date FROM fix)
  AND strftime('%w', (SELECT new_date FROM fix)) IS NOT NULL
  AND EXISTS (SELECT 1 FROM lesson known
              WHERE known.class_id = lesson.class_id AND known.date = (SELECT new_date FROM fix))
  AND enrollment_id NOT IN (SELECT enrollment_id FROM lesson
                            WHERE class_id = (SELECT class_id FROM fix)
                              AND date = (SELECT new_date FROM fix));
