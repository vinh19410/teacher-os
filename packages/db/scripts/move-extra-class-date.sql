-- GHI DỮ LIỆU: sao lưu D1 trước. Chuyển buổi còn nằm ở ngày cũ sang ngày lớp đã dời
-- tới, cho những ai chưa có buổi ở ngày mới, theo giờ lớp học ở ngày đó: để giờ cũ
-- thì đề thi có thể mở sớm cho cả lớp. Giữ nguyên điểm danh và ghi chú.
-- Thay bốn giá trị ở dòng WITH. Mã lớp và hai ngày lấy từ find-classes-with-extra-dates.sql.
-- STUDENTS là số học viên đang học còn giữ ngày cũ (students_on_date của ngày cũ).
-- Số này không khớp thì không dòng nào đổi: điền ngược hai ngày sẽ kéo cả lớp về ngày cũ.
WITH fix AS (SELECT 'CLASS_ID' AS class_id, 'OLD_DATE' AS old_date, 'NEW_DATE' AS new_date, 'STUDENTS' AS students)
UPDATE lesson
SET date = (SELECT new_date FROM fix),
    day = (strftime('%w', (SELECT new_date FROM fix)) + 6) % 7 + 1,
    (time, dur) = (SELECT known.time, known.dur FROM lesson known
                   JOIN enrollment e ON e.id = known.enrollment_id
                   WHERE known.class_id = (SELECT class_id FROM fix)
                     AND known.date = (SELECT new_date FROM fix)
                   GROUP BY known.time, known.dur
                   ORDER BY SUM(e.status = 'active') DESC, COUNT(*) DESC
                   LIMIT 1)
WHERE class_id = (SELECT class_id FROM fix)
  AND date = (SELECT old_date FROM fix)
  AND strftime('%w', (SELECT new_date FROM fix)) IS NOT NULL
  AND (SELECT COUNT(DISTINCT e.id) FROM lesson l
       JOIN enrollment e ON e.id = l.enrollment_id AND e.status = 'active'
       WHERE l.class_id = (SELECT class_id FROM fix)
         AND l.date = (SELECT old_date FROM fix)) = CAST((SELECT students FROM fix) AS INTEGER)
  AND EXISTS (SELECT 1 FROM lesson known
              WHERE known.class_id = lesson.class_id AND known.date = (SELECT new_date FROM fix))
  AND enrollment_id NOT IN (SELECT enrollment_id FROM lesson
                            WHERE class_id = (SELECT class_id FROM fix)
                              AND date = (SELECT new_date FROM fix));
